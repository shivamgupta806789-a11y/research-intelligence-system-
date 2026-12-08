import logging
from typing import Any
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, Response, status
from psycopg.types.json import Jsonb

from app.config import Settings
from app.db.connection import DatabaseManager
from app.dependencies import (
    get_app_settings,
    get_db_manager,
    get_embedding_service,
    get_planner_service,
    get_report_generator,
    get_research_engine,
)
from app.schemas.research import (
    FindingEvidenceResponse,
    FindingListResponse,
    FindingUpdateRequest,
    ResearchExecuteRequest,
    ResearchFindingResponse,
    ResearchReportResponse,
    ResearchRunListResponse,
    ResearchRunResponse,
)
from app.services.embeddings import EmbeddingError, GeminiEmbeddingService
from app.services.planner import ResearchQueryPlanner
from app.services.report_generator import (
    ResearchBrief,
    ResearchReportGenerator,
    render_report_markdown,
    render_report_pdf,
)
from app.services.research_engine import EvidenceAnalysisEngine, ResearchGenerationError
from app.services.retrieval import hybrid_retrieve

logger = logging.getLogger("document_copilot.research")

router = APIRouter(tags=["research"])


async def _fetch_findings_with_evidence(
    conn: Any,
    *,
    run_id: UUID | None = None,
    project_id: UUID | None = None,
    finding_type: str | None = None,
    saved_only: bool = False,
) -> list[ResearchFindingResponse]:
    clauses: list[str] = []
    params: list[Any] = []
    if run_id is not None:
        clauses.append("rf.run_id = %s")
        params.append(run_id)
    if project_id is not None:
        clauses.append("rf.project_id = %s")
        params.append(project_id)
    if finding_type is not None:
        clauses.append("rf.finding_type = %s")
        params.append(finding_type)
    if saved_only:
        clauses.append("rf.is_saved = true")

    where_sql = f"WHERE {' AND '.join(clauses)}" if clauses else ""
    findings_sql = f"""
        SELECT id, run_id, project_id, claim, description, finding_type, confidence, explanation, is_saved, created_at
        FROM research_findings rf
        {where_sql}
        ORDER BY rf.created_at DESC
    """
    async with conn.cursor() as cur:
        await cur.execute(findings_sql, tuple(params))
        finding_rows = list(await cur.fetchall())

        if not finding_rows:
            return []

        finding_ids = [row["id"] for row in finding_rows]
        await cur.execute(
            """
            SELECT
                fe.id,
                fe.finding_id,
                fe.chunk_id,
                dc.document_id,
                d.filename AS document_name,
                dc.chunk_index,
                dc.page_number,
                dc.section_title,
                dc.content AS excerpt,
                fe.relationship,
                fe.relevance_score
            FROM finding_evidence fe
            INNER JOIN document_chunks dc ON dc.id = fe.chunk_id
            INNER JOIN documents d ON d.id = dc.document_id
            WHERE fe.finding_id = ANY(%s)
            ORDER BY fe.relevance_score DESC
            """,
            (finding_ids,),
        )
        evidence_rows = list(await cur.fetchall())

    ev_by_finding: dict[UUID, list[FindingEvidenceResponse]] = {}
    for ev in evidence_rows:
        ev_by_finding.setdefault(ev["finding_id"], []).append(FindingEvidenceResponse(**ev))

    return [
        ResearchFindingResponse(**row, evidence=ev_by_finding.get(row["id"], []))
        for row in finding_rows
    ]


@router.post(
    "/api/projects/{project_id}/research",
    response_model=ResearchRunResponse,
    status_code=status.HTTP_201_CREATED,
)
async def execute_project_research(
    project_id: UUID,
    payload: ResearchExecuteRequest,
    settings: Settings = Depends(get_app_settings),
    db: DatabaseManager = Depends(get_db_manager),
    planner: ResearchQueryPlanner = Depends(get_planner_service),
    embedding_service: GeminiEmbeddingService = Depends(get_embedding_service),
    engine: EvidenceAnalysisEngine = Depends(get_research_engine),
) -> ResearchRunResponse:
    async with db.connection() as conn:
        async with conn.cursor() as cur:
            await cur.execute("SELECT id, name FROM research_projects WHERE id = %s", (project_id,))
            project_row = await cur.fetchone()
            if project_row is None:
                raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Project not found.")

            conv_id = payload.conversation_id
            if conv_id is not None:
                await cur.execute(
                    "SELECT id, project_id FROM conversations WHERE id = %s",
                    (conv_id,),
                )
                conv_row = await cur.fetchone()
                if conv_row is None:
                    raise HTTPException(
                        status_code=status.HTTP_404_NOT_FOUND,
                        detail="Conversation not found.",
                    )
            else:
                conv_title = payload.query[:60] if len(payload.query) <= 60 else payload.query[:57].rstrip() + "..."
                await cur.execute(
                    """
                    INSERT INTO conversations (title, project_id)
                    VALUES (%s, %s)
                    RETURNING id
                    """,
                    (conv_title, project_id),
                )
                conv_id = (await cur.fetchone())["id"]

            await cur.execute(
                """
                INSERT INTO research_runs (project_id, conversation_id, query, status, model_name)
                VALUES (%s, %s, %s, 'running', %s)
                RETURNING id
                """,
                (project_id, conv_id, payload.query, settings.gemini_chat_model),
            )
            run_id: UUID = (await cur.fetchone())["id"]
        await conn.commit()

    logger.info("Started research run id=%s project_id=%s", run_id, project_id)

    try:
        plan = await planner.plan(payload.query)
        async with db.connection() as conn:
            retrieval = await hybrid_retrieve(
                conn=conn,
                plan=plan,
                embedding_service=embedding_service,
                project_id=project_id,
                document_ids=payload.document_ids,
                per_query_limit=max(6, payload.max_chunks // 2),
                final_limit=payload.max_chunks,
            )

        validated = await engine.analyze(
            query=payload.query,
            plan=plan,
            chunks=retrieval.chunks,
        )
    except (EmbeddingError, ResearchGenerationError) as exc:
        async with db.connection() as conn:
            async with conn.cursor() as cur:
                await cur.execute(
                    "UPDATE research_runs SET status = 'failed', result = %s WHERE id = %s",
                    (Jsonb({"error": str(exc)}), run_id),
                )
            await conn.commit()
        raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc
    except Exception as exc:
        async with db.connection() as conn:
            async with conn.cursor() as cur:
                await cur.execute(
                    "UPDATE research_runs SET status = 'failed', result = %s WHERE id = %s",
                    (Jsonb({"error": "Research execution failed unexpectedly."}), run_id),
                )
            await conn.commit()
        logger.error("Unexpected research failure run_id=%s: %s", run_id, type(exc).__name__)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Research execution failed.",
        ) from exc

    result_payload: dict[str, Any] = {
        "executive_answer": validated.executive_answer,
        "citations": validated.citations,
        "cross_document_synthesis": validated.cross_document_synthesis,
        "related_questions": validated.related_questions,
        "citation_validation": validated.citation_validation_summary,
    }
    retrieval_meta: dict[str, Any] = {
        **retrieval.metadata,
        "plan": plan.to_dict(),
        "generation": {
            "model_used": validated.model_used,
            "used_fallback": validated.used_fallback,
            "retry_count": validated.retry_count,
            "latency_ms": validated.generation_latency_ms,
        },
    }

    async with db.connection() as conn:
        async with conn.cursor() as cur:
            for finding in validated.findings:
                await cur.execute(
                    """
                    INSERT INTO research_findings (
                        run_id, project_id, claim, description, finding_type, confidence, explanation
                    )
                    VALUES (%s, %s, %s, %s, %s, %s, %s)
                    RETURNING id
                    """,
                    (
                        run_id,
                        project_id,
                        finding.claim,
                        finding.description,
                        finding.finding_type,
                        finding.confidence,
                        finding.explanation,
                    ),
                )
                finding_id: UUID = (await cur.fetchone())["id"]

                if finding.evidence:
                    await cur.executemany(
                        """
                        INSERT INTO finding_evidence (finding_id, chunk_id, relationship, relevance_score)
                        VALUES (%s, %s, %s, %s)
                        ON CONFLICT (finding_id, chunk_id, relationship) DO NOTHING
                        """,
                        [
                            (finding_id, ev.chunk_id, ev.relationship, ev.relevance_score)
                            for ev in finding.evidence
                        ],
                    )

            # Sync research turn into the linked conversation history.
            await cur.execute(
                """
                INSERT INTO messages (conversation_id, role, content, citations)
                VALUES (%s, 'user', %s, %s), (%s, 'assistant', %s, %s)
                """,
                (
                    conv_id,
                    payload.query,
                    Jsonb([]),
                    conv_id,
                    validated.executive_answer,
                    Jsonb(validated.citations),
                ),
            )
            await cur.execute(
                "UPDATE conversations SET updated_at = now() WHERE id = %s",
                (conv_id,),
            )
            await cur.execute(
                "UPDATE research_projects SET updated_at = now() WHERE id = %s",
                (project_id,),
            )
            await cur.execute(
                """
                UPDATE research_runs
                SET status = 'completed',
                    model_name = %s,
                    result = %s,
                    retrieval_metadata = %s
                WHERE id = %s
                RETURNING id, project_id, conversation_id, query, status, result, model_name, retrieval_metadata, created_at, updated_at
                """,
                (
                    validated.model_used or settings.gemini_chat_model,
                    Jsonb(result_payload),
                    Jsonb(retrieval_meta),
                    run_id,
                ),
            )
            run_row = await cur.fetchone()
        await conn.commit()

        findings = await _fetch_findings_with_evidence(conn, run_id=run_id)

    logger.info("Completed research run id=%s findings=%d", run_id, len(findings))
    return ResearchRunResponse(**run_row, findings=findings)


@router.get("/api/research", response_model=ResearchRunListResponse)
async def list_all_research_runs(
    limit: int = Query(default=50, ge=1, le=200),
    db: DatabaseManager = Depends(get_db_manager),
) -> ResearchRunListResponse:
    async with db.connection() as conn:
        async with conn.cursor() as cur:
            await cur.execute(
                """
                SELECT id, project_id, conversation_id, query, status, result, model_name, retrieval_metadata, created_at, updated_at
                FROM research_runs
                ORDER BY created_at DESC
                LIMIT %s
                """,
                (limit,),
            )
            rows = list(await cur.fetchall())

        findings = await _fetch_findings_with_evidence(conn)

    findings_by_run: dict[UUID, list[ResearchFindingResponse]] = {}
    for f in findings:
        findings_by_run.setdefault(f.run_id, []).append(f)

    return ResearchRunListResponse(
        runs=[ResearchRunResponse(**r, findings=findings_by_run.get(r["id"], [])) for r in rows]
    )


@router.get("/api/projects/{project_id}/research", response_model=ResearchRunListResponse)
async def list_project_research_runs(
    project_id: UUID,
    db: DatabaseManager = Depends(get_db_manager),
) -> ResearchRunListResponse:
    async with db.connection() as conn:
        async with conn.cursor() as cur:
            await cur.execute("SELECT id FROM research_projects WHERE id = %s", (project_id,))
            if await cur.fetchone() is None:
                raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Project not found.")

            await cur.execute(
                """
                SELECT id, project_id, conversation_id, query, status, result, model_name, retrieval_metadata, created_at, updated_at
                FROM research_runs
                WHERE project_id = %s
                ORDER BY created_at DESC
                """,
                (project_id,),
            )
            rows = list(await cur.fetchall())

        findings = await _fetch_findings_with_evidence(conn, project_id=project_id)

    findings_by_run: dict[UUID, list[ResearchFindingResponse]] = {}
    for f in findings:
        findings_by_run.setdefault(f.run_id, []).append(f)

    return ResearchRunListResponse(
        runs=[ResearchRunResponse(**r, findings=findings_by_run.get(r["id"], [])) for r in rows]
    )


@router.get("/api/research/{run_id}", response_model=ResearchRunResponse)
async def get_research_run(
    run_id: UUID,
    db: DatabaseManager = Depends(get_db_manager),
) -> ResearchRunResponse:
    async with db.connection() as conn:
        async with conn.cursor() as cur:
            await cur.execute(
                """
                SELECT id, project_id, conversation_id, query, status, result, model_name, retrieval_metadata, created_at, updated_at
                FROM research_runs
                WHERE id = %s
                """,
                (run_id,),
            )
            row = await cur.fetchone()
            if row is None:
                raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Research run not found.")
        findings = await _fetch_findings_with_evidence(conn, run_id=run_id)

    return ResearchRunResponse(**row, findings=findings)


@router.get("/api/research/{run_id}/findings", response_model=FindingListResponse)
async def get_research_run_findings(
    run_id: UUID,
    db: DatabaseManager = Depends(get_db_manager),
) -> FindingListResponse:
    async with db.connection() as conn:
        async with conn.cursor() as cur:
            await cur.execute("SELECT id FROM research_runs WHERE id = %s", (run_id,))
            if await cur.fetchone() is None:
                raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Research run not found.")
        findings = await _fetch_findings_with_evidence(conn, run_id=run_id)

    return FindingListResponse(findings=findings)


@router.get("/api/findings", response_model=FindingListResponse)
async def list_findings(
    project_id: UUID | None = Query(default=None),
    finding_type: str | None = Query(default=None),
    saved_only: bool = Query(default=False),
    db: DatabaseManager = Depends(get_db_manager),
) -> FindingListResponse:
    async with db.connection() as conn:
        findings = await _fetch_findings_with_evidence(
            conn,
            project_id=project_id,
            finding_type=finding_type,
            saved_only=saved_only,
        )
    return FindingListResponse(findings=findings)


@router.patch("/api/findings/{finding_id}", response_model=ResearchFindingResponse)
async def update_finding_saved_state(
    finding_id: UUID,
    payload: FindingUpdateRequest,
    db: DatabaseManager = Depends(get_db_manager),
) -> ResearchFindingResponse:
    async with db.connection() as conn:
        async with conn.cursor() as cur:
            await cur.execute(
                """
                UPDATE research_findings
                SET is_saved = %s
                WHERE id = %s
                RETURNING id, run_id, project_id, claim, description, finding_type, confidence, explanation, is_saved, created_at
                """,
                (payload.is_saved, finding_id),
            )
            row = await cur.fetchone()
            if row is None:
                raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Finding not found.")
        await conn.commit()

        findings = await _fetch_findings_with_evidence(conn, run_id=row["run_id"])
    matched = next((f for f in findings if f.id == finding_id), None)
    if matched is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Finding not found.")
    return matched


async def _ensure_research_brief(
    run_id: UUID,
    db: DatabaseManager,
    generator: ResearchReportGenerator,
    force_regenerate: bool = False,
) -> tuple[UUID, ResearchBrief]:
    async with db.connection() as conn:
        async with conn.cursor() as cur:
            await cur.execute(
                """
                SELECT rr.id, rr.project_id, rr.query, rr.status, rr.result, rp.name AS project_name
                FROM research_runs rr
                INNER JOIN research_projects rp ON rp.id = rr.project_id
                WHERE rr.id = %s
                """,
                (run_id,),
            )
            run_row = await cur.fetchone()
            if run_row is None:
                raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Research run not found.")

        result_dict = dict(run_row["result"] or {})
        existing_report = result_dict.get("report")
        if existing_report and not force_regenerate:
            return run_row["project_id"], ResearchBrief.model_validate(existing_report)

        findings = await _fetch_findings_with_evidence(conn, run_id=run_id)

    brief = await generator.generate_brief(
        project_name=run_row["project_name"],
        query=run_row["query"],
        run_result=result_dict,
        findings=[f.model_dump(mode="json") for f in findings],
    )
    result_dict["report"] = brief.model_dump(mode="json")

    async with db.connection() as conn:
        async with conn.cursor() as cur:
            await cur.execute(
                "UPDATE research_runs SET result = %s WHERE id = %s",
                (Jsonb(result_dict), run_id),
            )
        await conn.commit()

    return run_row["project_id"], brief


@router.post("/api/research/{run_id}/report", response_model=ResearchReportResponse)
async def generate_research_report(
    run_id: UUID,
    regenerate: bool = Query(default=True),
    db: DatabaseManager = Depends(get_db_manager),
    generator: ResearchReportGenerator = Depends(get_report_generator),
) -> ResearchReportResponse:
    project_id, brief = await _ensure_research_brief(
        run_id=run_id,
        db=db,
        generator=generator,
        force_regenerate=regenerate,
    )
    logger.info("Generated research brief for run_id=%s", run_id)
    return ResearchReportResponse(
        run_id=run_id,
        project_id=project_id,
        report=brief.model_dump(mode="json"),
    )


@router.get("/api/research/{run_id}/report/markdown")
async def export_research_report_markdown(
    run_id: UUID,
    db: DatabaseManager = Depends(get_db_manager),
    generator: ResearchReportGenerator = Depends(get_report_generator),
) -> Response:
    _, brief = await _ensure_research_brief(run_id=run_id, db=db, generator=generator, force_regenerate=False)
    markdown = render_report_markdown(brief)
    return Response(
        content=markdown.encode("utf-8"),
        media_type="text/markdown; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="research-brief-{run_id}.md"'},
    )


@router.get("/api/research/{run_id}/report/pdf")
async def export_research_report_pdf(
    run_id: UUID,
    db: DatabaseManager = Depends(get_db_manager),
    generator: ResearchReportGenerator = Depends(get_report_generator),
) -> Response:
    _, brief = await _ensure_research_brief(run_id=run_id, db=db, generator=generator, force_regenerate=False)
    pdf_bytes = render_report_pdf(brief)
    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={"Content-Disposition": f'attachment; filename="research-brief-{run_id}.pdf"'},
    )
