from datetime import datetime, timezone
from io import StringIO

from fastapi import Depends, FastAPI, HTTPException, Response
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, joinedload

from app.auth import create_access_token, get_current_user, hash_password, verify_password
from app.config import settings
from app.database import Base, SessionLocal, engine, get_db
from app.models import Assembly, AssemblyItem, User
from app.schemas import (
    AssemblyOut,
    ItemOut,
    LoginRequest,
    RegistryRow,
    ScanBoxRequest,
    ScanItemRequest,
    TokenResponse,
    UserOut,
)

app = FastAPI(title=settings.app_name, docs_url=None, redoc_url=None)


def _normalize_code(raw: str) -> str:
    code = (raw or "").strip().replace("\r", "")
    if not code:
        raise HTTPException(status_code=400, detail="Пустой код")
    return code


def _assembly_out(assembly: Assembly, include_items: bool = True) -> AssemblyOut:
    items = []
    if include_items:
        items = [ItemOut.model_validate(item) for item in assembly.items]
    return AssemblyOut(
        id=assembly.id,
        box_code=assembly.box_code,
        status=assembly.status,
        created_at=assembly.created_at,
        completed_at=assembly.completed_at,
        items_count=len(assembly.items),
        assembler=assembly.user.full_name or assembly.user.username,
        items=items,
    )


@app.on_event("startup")
def startup() -> None:
    Base.metadata.create_all(bind=engine)
    db = SessionLocal()
    try:
        existing = db.scalar(select(User).where(User.username == settings.admin_username))
        if existing is None:
            db.add(
                User(
                    username=settings.admin_username,
                    full_name=settings.admin_full_name,
                    password_hash=hash_password(settings.admin_password),
                )
            )
            db.commit()
        elif not verify_password(settings.admin_password, existing.password_hash):
            existing.password_hash = hash_password(settings.admin_password)
            db.commit()
    finally:
        db.close()


@app.post("/api/login", response_model=TokenResponse)
def login(payload: LoginRequest, db: Session = Depends(get_db)) -> TokenResponse:
    user = db.scalar(select(User).where(User.username == payload.username.strip()))
    if user is None or not user.is_active or not verify_password(payload.password, user.password_hash):
        raise HTTPException(status_code=401, detail="Неверный логин или пароль")
    token = create_access_token(user.id, user.username)
    return TokenResponse(
        access_token=token,
        username=user.username,
        full_name=user.full_name or user.username,
    )


@app.get("/api/me", response_model=UserOut)
def me(user: User = Depends(get_current_user)) -> User:
    return user


@app.post("/api/assemblies/start", response_model=AssemblyOut)
def start_assembly(
    payload: ScanBoxRequest,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
) -> AssemblyOut:
    box_code = _normalize_code(payload.box_code)
    existing = db.scalar(select(Assembly).options(joinedload(Assembly.user), joinedload(Assembly.items)).where(Assembly.box_code == box_code))
    if existing is not None:
        if existing.status == "completed":
            raise HTTPException(status_code=409, detail="Эта коробка уже собрана и закрыта")
        return _assembly_out(existing)

    assembly = Assembly(box_code=box_code, user_id=user.id, status="in_progress")
    db.add(assembly)
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        existing = db.scalar(select(Assembly).options(joinedload(Assembly.user), joinedload(Assembly.items)).where(Assembly.box_code == box_code))
        if existing is None:
            raise HTTPException(status_code=409, detail="Не удалось создать сборку коробки")
        if existing.status == "completed":
            raise HTTPException(status_code=409, detail="Эта коробка уже собрана и закрыта")
        return _assembly_out(existing)
    db.refresh(assembly)
    assembly = db.scalar(
        select(Assembly).options(joinedload(Assembly.user), joinedload(Assembly.items)).where(Assembly.id == assembly.id)
    )
    return _assembly_out(assembly)


@app.get("/api/assemblies/active", response_model=AssemblyOut | None)
def active_assembly(
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
) -> AssemblyOut | None:
    assembly = db.scalar(
        select(Assembly)
        .options(joinedload(Assembly.user), joinedload(Assembly.items))
        .where(Assembly.user_id == user.id, Assembly.status == "in_progress")
        .order_by(Assembly.id.desc())
    )
    if assembly is None:
        return None
    return _assembly_out(assembly)


@app.get("/api/assemblies/{assembly_id}", response_model=AssemblyOut)
def get_assembly(
    assembly_id: int,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
) -> AssemblyOut:
    assembly = db.scalar(
        select(Assembly).options(joinedload(Assembly.user), joinedload(Assembly.items)).where(Assembly.id == assembly_id)
    )
    if assembly is None:
        raise HTTPException(status_code=404, detail="Сборка не найдена")
    _ = user
    return _assembly_out(assembly)


@app.post("/api/assemblies/{assembly_id}/items", response_model=AssemblyOut)
def scan_item(
    assembly_id: int,
    payload: ScanItemRequest,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
) -> AssemblyOut:
    product_code = _normalize_code(payload.product_code)
    assembly = db.scalar(
        select(Assembly).options(joinedload(Assembly.user), joinedload(Assembly.items)).where(Assembly.id == assembly_id)
    )
    if assembly is None:
        raise HTTPException(status_code=404, detail="Сборка не найдена")
    if assembly.status != "in_progress":
        raise HTTPException(status_code=409, detail="Сборка этой коробки уже завершена")
    if product_code == assembly.box_code:
        raise HTTPException(status_code=400, detail="Это код коробки, а не товара")

    duplicate = db.scalar(select(AssemblyItem).where(AssemblyItem.product_code == product_code))
    if duplicate is not None:
        if duplicate.assembly_id == assembly.id:
            raise HTTPException(status_code=409, detail="Этот код уже есть в текущей коробке")
        raise HTTPException(status_code=409, detail="Этот код уже зафиксирован в другой коробке")

    db.add(AssemblyItem(assembly_id=assembly.id, product_code=product_code))
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(status_code=409, detail="Этот код уже зафиксирован")
    assembly = db.scalar(
        select(Assembly).options(joinedload(Assembly.user), joinedload(Assembly.items)).where(Assembly.id == assembly_id)
    )
    _ = user
    return _assembly_out(assembly)


@app.post("/api/assemblies/{assembly_id}/complete", response_model=AssemblyOut)
def complete_assembly(
    assembly_id: int,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
) -> AssemblyOut:
    assembly = db.scalar(
        select(Assembly).options(joinedload(Assembly.user), joinedload(Assembly.items)).where(Assembly.id == assembly_id)
    )
    if assembly is None:
        raise HTTPException(status_code=404, detail="Сборка не найдена")
    if assembly.status == "completed":
        return _assembly_out(assembly)
    if not assembly.items:
        raise HTTPException(status_code=400, detail="Нельзя завершить пустую коробку")
    assembly.status = "completed"
    assembly.completed_at = datetime.now(timezone.utc)
    db.commit()
    assembly = db.scalar(
        select(Assembly).options(joinedload(Assembly.user), joinedload(Assembly.items)).where(Assembly.id == assembly_id)
    )
    _ = user
    return _assembly_out(assembly)


@app.get("/api/registry", response_model=list[RegistryRow])
def registry(
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
) -> list[RegistryRow]:
    _ = user
    rows = db.execute(
        select(
            Assembly.id,
            Assembly.box_code,
            Assembly.status,
            Assembly.created_at,
            Assembly.completed_at,
            User.full_name,
            User.username,
            func.count(AssemblyItem.id),
        )
        .join(User, User.id == Assembly.user_id)
        .outerjoin(AssemblyItem, AssemblyItem.assembly_id == Assembly.id)
        .where(Assembly.status == "completed")
        .group_by(Assembly.id, User.full_name, User.username)
        .order_by(Assembly.completed_at.desc())
    ).all()
    return [
        RegistryRow(
            id=row[0],
            box_code=row[1],
            status=row[2],
            created_at=row[3],
            completed_at=row[4],
            assembler=row[5] or row[6],
            items_count=row[7],
        )
        for row in rows
    ]


@app.get("/api/registry/{assembly_id}/export.csv")
def export_csv(
    assembly_id: int,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
) -> Response:
    assembly = db.scalar(
        select(Assembly).options(joinedload(Assembly.user), joinedload(Assembly.items)).where(Assembly.id == assembly_id)
    )
    if assembly is None:
        raise HTTPException(status_code=404, detail="Сборка не найдена")
    _ = user
    buf = StringIO()
    buf.write("box_code;product_code;scanned_at\n")
    for item in assembly.items:
        scanned = item.scanned_at.isoformat() if item.scanned_at else ""
        buf.write(f"{assembly.box_code};{item.product_code};{scanned}\n")
    filename = f"box_{assembly.id}.csv"
    return Response(
        content=buf.getvalue().encode("utf-8-sig"),
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


@app.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok"}


app.mount("/static", StaticFiles(directory="app/static"), name="static")


@app.get("/")
def index() -> FileResponse:
    return FileResponse("app/templates/index.html")
