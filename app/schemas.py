from datetime import datetime

from pydantic import BaseModel, Field


class LoginRequest(BaseModel):
    username: str
    password: str


class TokenResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    full_name: str
    username: str


class UserOut(BaseModel):
    id: int
    username: str
    full_name: str

    model_config = {"from_attributes": True}


class ItemOut(BaseModel):
    id: int
    product_code: str
    scanned_at: datetime

    model_config = {"from_attributes": True}


class AssemblyOut(BaseModel):
    id: int
    box_code: str
    status: str
    created_at: datetime
    completed_at: datetime | None
    items_count: int = 0
    assembler: str = ""
    items: list[ItemOut] = Field(default_factory=list)

    model_config = {"from_attributes": True}


class ScanBoxRequest(BaseModel):
    box_code: str


class ScanItemRequest(BaseModel):
    product_code: str


class RegistryRow(BaseModel):
    id: int
    box_code: str
    status: str
    items_count: int
    assembler: str
    created_at: datetime
    completed_at: datetime | None
