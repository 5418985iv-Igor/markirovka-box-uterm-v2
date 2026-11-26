import argparse
import sys

from sqlalchemy import select

from app.auth import hash_password
from app.database import SessionLocal
from app.models import User


def main() -> int:
    parser = argparse.ArgumentParser(description="Создать пользователя Ю-Терм. Маркировка")
    parser.add_argument("--username", required=True)
    parser.add_argument("--password", required=True)
    parser.add_argument("--full-name", default="")
    args = parser.parse_args()

    db = SessionLocal()
    try:
        existing = db.scalar(select(User).where(User.username == args.username))
        if existing:
            existing.password_hash = hash_password(args.password)
            existing.full_name = args.full_name or existing.full_name
            existing.is_active = True
            db.commit()
            print(f"Обновлён пользователь {args.username}")
            return 0
        db.add(User(username=args.username, full_name=args.full_name, password_hash=hash_password(args.password)))
        db.commit()
        print(f"Создан пользователь {args.username}")
        return 0
    finally:
        db.close()


if __name__ == "__main__":
    sys.exit(main())
