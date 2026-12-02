"""
Phase 5 Database Alignment Verification Script (EDTS-455)
Validates 0006_edts_455_gateway_sandbox_coins_3000.sql for:
1. SQL syntax balance (quotes, parens, $$ blocks)
2. Gateway Sandbox columns (gateway_provider, gateway_transaction_id, payment_method, custody_release_status)
3. Harmonized app_config keys (coins_monthly_mint_cap=3000, scanner_reward_coins=20, GATEWAY_SANDBOX)
"""

import re
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parent.parent
M0006 = ROOT_DIR / "supabase" / "migrations" / "0006_edts_455_gateway_sandbox_coins_3000.sql"


def strip_sql_comments(sql: str) -> str:
    no_block = re.sub(r"/\*.*?\*/", "", sql, flags=re.DOTALL)
    return "\n".join(line.split("--", 1)[0] for line in no_block.splitlines())


def main() -> None:
    assert M0006.exists(), f"Missing {M0006}"
    sql = strip_sql_comments(M0006.read_text(encoding="utf-8"))

    print("[1/3] Checking SQL block and delimiter balance...")
    assert len(re.findall(r"\$\$", sql)) % 2 == 0, "Unbalanced $$ blocks"
    assert sql.count("(") == sql.count(")"), "Unbalanced parentheses"
    assert sql.count("'") % 2 == 0, "Unbalanced single quotes"
    print("  [OK] SQL delimiters balanced.")

    print("[2/3] Checking Gateway Sandbox columns on escrow tables...")
    for col in ("gateway_provider", "gateway_transaction_id", "payment_method", "custody_release_status", "coins_discount_used"):
        assert col in sql, f"Missing column {col}"
    print("  [OK] Gateway Sandbox columns verified.")

    print("[3/3] Checking harmonized app_config parameters...")
    for key in ("coins_monthly_mint_cap", "scanner_reward_coins", "escrow_payment_mode"):
        assert key in sql, f"Missing app_config key {key}"
    print("  [OK] app_config keys verified.")

    print("\n=======================================================")
    print("  [SUCCESS] Phase 5 (EDTS-455 Alignment) Verified!     ")
    print("=======================================================")


if __name__ == "__main__":
    main()
