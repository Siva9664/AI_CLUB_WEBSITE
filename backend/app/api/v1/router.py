from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session
from app.core.config import settings
from app.core.database import get_db

router = APIRouter()

# Placeholder health endpoint already in main, add a sample endpoint
@router.get("/ping", summary="Simple ping")
async def ping():
    return {"msg": "pong"}

# More routers will be added here for auth, assessments, etc.
