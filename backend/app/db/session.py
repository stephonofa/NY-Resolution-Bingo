from collections.abc import AsyncGenerator

from sqlalchemy.ext.asyncio import (
    AsyncSession,
    async_sessionmaker,
    create_async_engine
)

from app.core.config import settings

# Create the async engine using the DATABASE_URL from settings (non-blocking DB I/O via asyncpg)
engine = create_async_engine(
    settings.DATABASE_URL, 
    pool_pre_ping=True
    )

# Create a sessionmaker factory for AsyncSession objects
AsyncSessionLocal = async_sessionmaker(
    bind=engine,
    class_=AsyncSession,
    autoflush=False,
    autocommit=False,   # kept for parity; async sessions also should not autocommit
    expire_on_commit=False,  # common in APIs so returned objects still have attributes
)

async def get_db() -> AsyncGenerator[AsyncSession, None]:
    """
    FastAPI dependency that provides an AsyncSession and guarantees cleanup.

    Usage:
        @router.get(...)
        async def route(db: AsyncSession = Depends(get_db)):
            result = await db.execute(...)
    """
    async with AsyncSessionLocal() as session:
        try:
            yield session
        finally:
            # Ensure the session is closed after use even though 'async with' should handle it through context management
            await session.close()