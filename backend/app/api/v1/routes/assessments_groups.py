"""Student groups used for assessment eligibility."""

from fastapi import APIRouter, Depends
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import require_permission
from app.core.audit import audit
from app.core.database import execute, get_session, one
from app.services.assessments import clock
from app.services.assessments.common import iso, new_id, problem
from app.services.assessments.eligibility import GroupIn, group_rows, resolve_members

PREFIX = "/admin/student-groups"
TAGS = ["assessments-admin"]
router = APIRouter()
read_perm = require_permission("assessments:manage", "assessments:monitor", any_of=True)
manage = require_permission("assessments:manage")


def _view(row: dict) -> dict:
    return {
        "id": row["id"],
        "name": row["name"],
        "description": row["description"],
        "batch": row["batch"],
        "student_ids": list(row["student_ids"] or []),
        "member_count": len(row["student_ids"] or []),
        "created_at": iso(row["created_at"]),
    }


async def _members(db: AsyncSession, group_id: str, student_ids: list[str]) -> None:
    await execute(db, "DELETE FROM assessment_group_members WHERE group_id = :g", {"g": group_id})
    if student_ids:
        await execute(
            db, "INSERT INTO assessment_group_members (group_id, student_id) VALUES (:g, :s)", [{"g": group_id, "s": sid} for sid in student_ids]
        )


@router.get("")
async def list_groups(_user: dict = Depends(read_perm), db: AsyncSession = Depends(get_session)) -> dict:
    found = await group_rows(db)
    return {"items": [_view(row) for row in found], "total": len(found)}


@router.post("", status_code=201)
async def create_group(body: GroupIn, user: dict = Depends(manage), db: AsyncSession = Depends(get_session)) -> dict:
    members = await resolve_members(db, body)
    group_id = new_id()
    try:
        await execute(
            db,
            """INSERT INTO assessment_student_groups (id, name, batch, description, created_by, created_at)
                             VALUES (:id, :name, :batch, :description, :actor, :at)""",
            {"id": group_id, "name": body.name, "batch": body.batch, "description": body.description, "actor": user["id"], "at": clock.now()},
        )
    except IntegrityError as error:
        await db.rollback()
        raise problem(409, "A group with this name already exists.", "DUPLICATE_GROUP") from error
    await _members(db, group_id, members)
    await audit(db, user["id"], "assessment.group_created", "assessment-group", group_id, {"members": len(members)})
    await db.commit()
    return _view((await group_rows(db, group_id))[0])


@router.get("/{group_id}")
async def get_group(group_id: str, _user: dict = Depends(read_perm), db: AsyncSession = Depends(get_session)) -> dict:
    found = await group_rows(db, group_id)
    if not found:
        raise problem(404, "Group not found.", "NOT_FOUND")
    return _view(found[0])


@router.put("/{group_id}")
async def update_group(group_id: str, body: GroupIn, user: dict = Depends(manage), db: AsyncSession = Depends(get_session)) -> dict:
    if not await one(db, "SELECT id FROM assessment_student_groups WHERE id = :id FOR UPDATE", {"id": group_id}):
        raise problem(404, "Group not found.", "NOT_FOUND")
    members = await resolve_members(db, body)
    try:
        await execute(
            db,
            "UPDATE assessment_student_groups SET name = :name, batch = :batch, description = :description WHERE id = :id",
            {"name": body.name, "batch": body.batch, "description": body.description, "id": group_id},
        )
    except IntegrityError as error:
        await db.rollback()
        raise problem(409, "A group with this name already exists.", "DUPLICATE_GROUP") from error
    await _members(db, group_id, members)
    await audit(db, user["id"], "assessment.group_updated", "assessment-group", group_id, {"members": len(members)})
    await db.commit()
    return _view((await group_rows(db, group_id))[0])


@router.delete("/{group_id}", status_code=204)
async def delete_group(group_id: str, user: dict = Depends(manage), db: AsyncSession = Depends(get_session)) -> None:
    if not await execute(db, "DELETE FROM assessment_student_groups WHERE id = :id", {"id": group_id}):
        raise problem(404, "Group not found.", "NOT_FOUND")
    await audit(db, user["id"], "assessment.group_deleted", "assessment-group", group_id)
    await db.commit()
