from sqlalchemy import String
from sqlalchemy.orm import Mapped, mapped_column
from app.db.base import Base

class User(Base):
    __tablename__ = "users"

    # User ID
    id: Mapped[int] = mapped_column(primary_key=True)
    # User email address (must contain characters up to 320 length)
    email: Mapped[str] = mapped_column(String(320), unique=True, index=True, nullable=False)
    # User hashed password (must contain characters up to 255 length)
    hashed_password: Mapped[str] = mapped_column(String(255), nullable=False)