"""Seed eight demo shops with 3 months to 3 years of history.

Each shop is created through the real HTTP API (so every invariant, ledger
entry and stock movement is valid), then its rows are backdated and its plan is
switched with direct SQL as the local PostgreSQL superuser.

Usage, from ``backend/`` (docker db running):

    uv run python scripts/seed_demo.py            # add missing demo shops
    uv run python scripts/seed_demo.py --reset    # wipe demo shops first

Every demo account uses the password ``DemoPass123!``.
"""

from __future__ import annotations

import argparse
import asyncio
import os
import random
from datetime import date, timedelta

import httpx
import psycopg

from app.main import app

PASSWORD = "DemoPass123!"  # noqa: S105 - demo accounts only
DSN = os.environ.get(
    "SEED_SUPERUSER_DSN", "postgresql://postgres:postgres@localhost:55432/mystore"
)
API = "/api/v1"
rng = random.Random(42)  # noqa: S311 - reproducible demo data, not crypto

# ---------------------------------------------------------------------------
# Demo shop definitions.  Item: (name, price_rupees, axis?) where axis is
# (group name, choices, extra rupees per step).
# ---------------------------------------------------------------------------
BUSINESSES: list[dict] = [
    {
        "slug": "demo-kirana",
        "email": "kirana@demo.mystore.dev",
        "owner": "Ramesh Sharma",
        "name": "Sharma Kirana Store",
        "whatsapp": "+919811122334",
        "area": "Kothrud",
        "city": "Pune",
        "state": "Maharashtra",
        "pincode": "411038",
        "gst": True,
        "age_days": 1000,
        "plan": ("shop_pro", "yearly", "active"),
        "tagline": "Fresh stock daily - home delivery in Kothrud",
        "catalog": {
            "Staples": [
                ("Basmati Rice", 120, ("Weight", ["1 kg", "5 kg"], 480)),
                ("Toor Dal", 160, ("Weight", ["500 g", "1 kg"], 160)),
                ("Sugar", 45, None),
            ],
            "Snacks": [("Parle-G Biscuit", 10, None), ("Namkeen Mixture", 80, None)],
            "Dairy": [("Amul Milk 500 ml", 30, None), ("Paneer 200 g", 90, None)],
        },
        "customers": ["Asha Devi", "Vikram Patil", "Sunita Joshi", "Imran Shaikh"],
        "expenses": ["Shop rent", "Wholesale stock", "Electricity bill"],
    },
    {
        "slug": "demo-bakery",
        "email": "bakery@demo.mystore.dev",
        "owner": "Meera Fernandes",
        "name": "Sweet Crumb Bakery",
        "whatsapp": "+919822233445",
        "area": "Bandra West",
        "city": "Mumbai",
        "state": "Maharashtra",
        "pincode": "400050",
        "gst": False,
        "age_days": 720,
        "plan": ("solo", "quarterly", "active"),
        "tagline": "Eggless cakes, fresh bread, custom orders",
        "catalog": {
            "Cakes": [
                ("Chocolate Truffle", 650, ("Weight", ["500 g", "1 kg"], 550)),
                ("Fresh Cream Vanilla", 550, ("Weight", ["500 g", "1 kg"], 450)),
            ],
            "Breads": [("Sourdough Loaf", 180, None), ("Multigrain Bread", 90, None)],
            "Cookies": [("Butter Cookies 250 g", 160, None)],
        },
        "customers": ["Riya Kapoor", "Aarav Mehta", "Neha Kulkarni", "Sanjay Rao", "Priya Nair"],
        "expenses": ["Flour and butter", "Oven repair", "Packaging"],
    },
    {
        "slug": "demo-tailor",
        "email": "tailor@demo.mystore.dev",
        "owner": "Imtiaz Ansari",
        "name": "Perfect Fit Tailors",
        "whatsapp": "+919833344556",
        "area": "Chandni Chowk",
        "city": "Delhi",
        "state": "Delhi",
        "pincode": "110006",
        "gst": False,
        "age_days": 95,
        "plan": ("trial_90d", "free", "trialing"),
        "tagline": "Stitching, alterations, blouse work",
        "catalog": {
            "Stitching": [
                ("Shirt Stitching", 450, None),
                ("Trouser Stitching", 550, None),
                ("Blouse Stitching", 700, ("Size", ["32", "34", "36", "38"], 60)),
            ],
            "Alteration": [("Trouser Hemming", 120, None), ("Zip Replacement", 150, None)],
        },
        "customers": ["Kavita Singh", "Rohit Verma", "Anjali Gupta"],
        "expenses": ["Thread and buttons", "Sewing machine service"],
    },
    {
        "slug": "demo-mobile",
        "email": "mobile@demo.mystore.dev",
        "owner": "Yusuf Khan",
        "name": "QuickFix Mobile Repair",
        "whatsapp": "+919844455667",
        "area": "MI Road",
        "city": "Jaipur",
        "state": "Rajasthan",
        "pincode": "302001",
        "gst": False,
        "age_days": 380,
        "plan": ("free_basic", "free", "active"),
        "tagline": "Screen repair while you wait",
        "catalog": {
            "Repairs": [
                ("Screen Replacement", 1500, ("Model", ["Android", "iPhone"], 2500)),
                ("Battery Replacement", 800, None),
                ("Charging Port Repair", 600, None),
            ],
            "Accessories": [("Tempered Glass", 150, None), ("Fast Charger", 450, None)],
        },
        "customers": ["Deepak Sharma", "Fatima Sheikh", "Arjun Yadav", "Meena Jain"],
        "expenses": ["Spare parts", "Shop rent"],
    },
    {
        "slug": "demo-tiffin",
        "email": "tiffin@demo.mystore.dev",
        "owner": "Lata Deshmukh",
        "name": "Ghar Ka Tiffin",
        "whatsapp": "+919855566778",
        "area": "College Road",
        "city": "Nashik",
        "state": "Maharashtra",
        "pincode": "422005",
        "gst": True,
        "age_days": 540,
        "plan": ("shop_pro", "quarterly", "active"),
        "tagline": "Home-style lunch and dinner subscriptions",
        "catalog": {
            "Meals": [
                ("Veg Thali", 120, None),
                ("Dal Rice Combo", 90, None),
                ("Monthly Lunch Plan", 2600, None),
            ],
            "Extras": [("Extra Roti", 10, ("Count", ["2", "4"], 10)), ("Sweet of the Day", 40, None)],
        },
        "customers": ["Pooja Pawar", "Sachin More", "Ritu Agarwal", "Sameer Kulkarni"],
        "expenses": ["Vegetables", "Gas cylinder", "Delivery fuel"],
    },
    {
        "slug": "demo-salon",
        "email": "salon@demo.mystore.dev",
        "owner": "Nagesh Rao",
        "name": "Style Zone Salon",
        "whatsapp": "+919866677889",
        "area": "Indiranagar",
        "city": "Bengaluru",
        "state": "Karnataka",
        "pincode": "560038",
        "gst": True,
        "age_days": 850,
        "plan": ("solo", "yearly", "active"),
        "tagline": "Haircut, beard, bridal grooming",
        "catalog": {
            "Hair": [
                ("Haircut", 350, ("Style", ["Classic", "Fade", "Layered"], 100)),
                ("Beard Trim", 150, None),
                ("Hair Colour", 900, None),
            ],
            "Bridal": [("Bridal Package", 6500, None)],
        },
        "customers": ["Karan Shetty", "Divya Iyer", "Rahul Nayak", "Ananya Hegde", "Vivek Gowda"],
        "expenses": ["Salon rent", "Products", "Electricity bill"],
    },
    {
        "slug": "demo-stationery",
        "email": "stationery@demo.mystore.dev",
        "owner": "Anil Jain",
        "name": "Jain Stationery Mart",
        "whatsapp": "+919877788990",
        "area": "Sarafa Bazaar",
        "city": "Indore",
        "state": "Madhya Pradesh",
        "pincode": "452002",
        "gst": False,
        "age_days": 150,
        "plan": ("free_basic", "free", "active"),
        "tagline": "School and office supplies",
        "catalog": {
            "School": [("Classmate Notebook", 60, None), ("Gel Pen", 15, ("Pack", ["Single", "Pack of 10"], 135))],
            "Office": [("A4 Paper Ream", 280, None), ("Stapler", 120, None)],
        },
        "customers": ["Manish Agrawal", "Sonal Bansal"],
        "expenses": ["Paper supplier"],
    },
    {
        "slug": "demo-clinic",
        "email": "clinic@demo.mystore.dev",
        "owner": "Dr. Nisha Kulkarni",
        "name": "Arogya Family Clinic",
        "whatsapp": "+919888899001",
        "area": "Dharampeth",
        "city": "Nagpur",
        "state": "Maharashtra",
        "pincode": "440010",
        "gst": False,
        "age_days": 45,
        "plan": ("trial_90d", "free", "trialing"),
        "tagline": "General physician - evening consultations",
        "catalog": {
            "Consultations": [
                ("General Consultation", 300, None),
                ("Follow-up Visit", 150, None),
                ("Home Visit", 800, None),
            ],
            "Services": [("Dressing", 100, None), ("Injection", 50, None)],
        },
        "customers": ["Prakash Deshpande", "Shalini Wagh"],
        "expenses": ["Medical supplies", "Clinic rent"],
    },
    {
        "slug": "demo-astrologer",
        "email": "astrologer@demo.mystore.dev",
        "owner": "Pandit Shastri",
        "name": "Jyotish Kendra",
        "whatsapp": "+919899900112",
        "area": "Civil Lines",
        "city": "Udaipur",
        "state": "Rajasthan",
        "pincode": "313001",
        "gst": False,
        "age_days": 1100,
        "plan": ("shop_pro", "yearly", "active"),
        "tagline": "Kundli, matchmaking and gemstone guidance",
        "catalog": {
            "Consultations": [
                ("Kundli Reading", 1100, None, 45),
                ("Matchmaking", 800, None, 30),
                ("Gemstone Consultation", 500, None, 20),
            ],
            "Remedies": [
                ("Rudraksha Mala", 350, None),
                ("Gemstone Ring", 2100, ("Stone", ["Amethyst", "Ruby", "Emerald"], 900)),
                ("Havan Kit", 450, None),
            ],
        },
        "customers": ["Meena Bhatt", "Rajesh Vyas", "Pooja Trivedi"],
        "expenses": ["Puja samagri", "Office rent", "Electricity bill"],
    },
    {
        "slug": "demo-promoter",
        "email": "promoter@demo.mystore.dev",
        "owner": "Kabir Malhotra",
        "name": "Boost Social Studio",
        "whatsapp": "+919700011223",
        "area": "HSR Layout",
        "city": "Bengaluru",
        "state": "Karnataka",
        "pincode": "560102",
        "gst": True,
        "age_days": 180,
        "plan": ("solo", "quarterly", "active"),
        "tagline": "Paid promotions for Instagram and YouTube creators",
        "catalog": {
            "Promotions": [
                ("Instagram Story Promo", 1500, None, 20),
                ("Reel Promotion", 3000, ("Reach Pack", ["10k", "50k", "100k"], 2500), 30),
                ("YouTube Shoutout", 5000, None, 60),
            ],
            "Packages": [
                ("Monthly Growth Pack", 9000, ("Months", ["1", "3", "6"], 8000)),
                ("Content Audit", 1200, None),
            ],
        },
        "customers": ["Riya Kapoor", "Aniket Rao", "Sneha Pillai", "Rahul Bose"],
        "expenses": ["Ad tools", "Internet bill", "Laptop EMI"],
    },
    {
        "slug": "demo-nails",
        "email": "nails@demo.mystore.dev",
        "owner": "Aarohi Shah",
        "name": "Glow by Aarohi",
        "whatsapp": "+919711122334",
        "area": "Vastrapur",
        "city": "Ahmedabad",
        "state": "Gujarat",
        "pincode": "380015",
        "gst": False,
        "age_days": 400,
        "plan": ("trial_90d", "free", "trialing"),
        "tagline": "Nail art and bridal mehendi at your doorstep",
        "catalog": {
            "Nails": [
                ("Gel Polish", 500, ("Shade", ["Nude", "Red", "Chrome"], 150), 45),
                ("Nail Extensions", 800, ("Style", ["Plain", "Art"], 400), 90),
                ("Nail Art Kit", 450, None),
            ],
            "Mehendi": [
                ("Bridal Mehendi", 2500, ("Coverage", ["Hands", "Hands + Feet"], 2000), 180),
                ("Party Mehendi", 300, None, 30),
            ],
        },
        "customers": ["Khushi Patel", "Nidhi Mehta", "Tanvi Desai"],
        "expenses": ["Nail supplies", "Travel fuel", "Mehendi cones"],
    },
    {
        "slug": "demo-healer",
        "email": "healer@demo.mystore.dev",
        "owner": "Sanya Oberoi",
        "name": "Peace Within Healing",
        "whatsapp": "+919722233445",
        "area": "Green Park",
        "city": "New Delhi",
        "state": "Delhi",
        "pincode": "110016",
        "gst": False,
        "age_days": 700,
        "plan": ("free_basic", "free", "active"),
        "tagline": "Reiki, chakra balancing and crystal remedies",
        "catalog": {
            "Sessions": [
                ("Reiki Session", 1200, None, 60),
                ("Chakra Balancing", 900, None, 45),
                ("Distance Healing", 700, None, 30),
            ],
            "Remedies": [
                ("Crystal Set", 600, ("Set", ["Calm", "Focus", "Sleep"], 250)),
                ("Bach Flower Remedy", 250, None),
            ],
        },
        "customers": ["Ishita Sen", "Mohit Arora", "Leela Nair", "Vandana Kapoor"],
        "expenses": ["Crystals and supplies", "Studio rent"],
    },
    {
        "slug": "demo-superstore",
        "email": "superstore@demo.mystore.dev",
        "owner": "Neelam Chawla",
        "name": "Chawla Supermart",
        "whatsapp": "+919733344556",
        "area": "Sector 18",
        "city": "Noida",
        "state": "Uttar Pradesh",
        "pincode": "201301",
        "gst": True,
        "age_days": 1200,
        "plan": ("shop_pro", "yearly", "active"),
        "full": True,
        "tagline": "Everything for the home - open 9 am to 9 pm",
        "catalog": {
            "Grocery": [
                ("Atta 5 kg", 260, None),
                ("Sunflower Oil", 145, ("Pack", ["1 L", "5 L"], 580)),
                ("Rice 1 kg", 55, None),
            ],
            "Home care": [("Detergent 1 kg", 110, None), ("Floor Cleaner", 99, None)],
            "Personal care": [("Soap", 35, ("Pack", ["Single", "Pack of 4"], 105))],
        },
        "customers": ["Nitin Verma", "Preeti Saxena", "Amit Chauhan", "Ritu Bansal", "Sameer Khan"],
        "expenses": ["Stock purchase", "Shop rent", "Staff salary"],
    },
]

TIME_COLUMNS: dict[str, list[str]] = {
    "orders": ["created_at", "updated_at", "confirmed_at", "completed_at", "canceled_at", "invoiced_at"],
    "order_items": ["created_at", "updated_at"],
    "order_payments": ["created_at", "updated_at", "occurred_at", "verified_at"],
    "customer_ledger_entries": ["created_at", "occurred_at"],
    "customers": ["created_at", "updated_at"],
    "catalog_items": ["created_at", "updated_at"],
    "money_entries": ["created_at", "updated_at", "occurred_at"],
    "tasks": ["created_at", "updated_at", "completed_at", "remind_at"],
}


def auth_header(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


def check(response: httpx.Response, what: str) -> dict:
    if response.status_code >= 400:
        raise RuntimeError(f"{what} failed [{response.status_code}]: {response.text[:400]}")
    return response.json() if response.content else {}


async def sign_in(client: httpx.AsyncClient, email: str, owner: str) -> str:
    login = await client.post(f"{API}/auth/login", json={"email": email, "password": PASSWORD})
    if login.status_code < 400:
        return login.json()["access_token"]
    registered = await client.post(
        f"{API}/auth/register",
        json={"email": email, "password": PASSWORD, "full_name": owner},
    )
    return check(registered, f"register {email}")["access_token"]


async def shift(conn: psycopg.Connection, table: str, key: str, value: str, days: int) -> None:
    columns = TIME_COLUMNS[table]
    sets = ", ".join(f"{column} = {column} - make_interval(days => %s)" for column in columns)
    await conn.execute(
        f"UPDATE {table} SET {sets} WHERE {key} = %s",  # noqa: S608 - fixed identifiers
        [days] * len(columns) + [value],
    )


async def seed_business(
    client: httpx.AsyncClient, db: psycopg.AsyncConnection, business: dict
) -> str:
    token = await sign_in(client, business["email"], business["owner"])
    headers = auth_header(token)

    shop = await client.get(f"{API}/auth/me", headers=headers)
    memberships = check(shop, "me").get("memberships") or []
    existing = next((row for row in memberships if row.get("slug") == business["slug"]), None)
    if existing:
        return f"skipped (already exists): {business['slug']}"
    merchant_id = check(
        await client.post(
            f"{API}/merchants",
            headers=headers,
            json={
                "display_name": business["name"],
                "whatsapp_number": business["whatsapp"],
                "slug": business["slug"],
            },
        ),
        "onboard",
    )["merchant_id"]

    # ---- profile / storefront -------------------------------------------
    link_host = business["slug"].removeprefix("demo-")
    check(
        await client.patch(
            f"{API}/m/{merchant_id}/settings",
            headers=headers,
            json={
                "merchant": {"display_name": business["name"]},
                "storefront": {
                    "tagline": business["tagline"],
                    "location_label": f"{business['area']}, {business['city']}",
                    "full_address": (
                        f"{business['name']}, {business['area']}, "
                        f"{business['city']}, {business['state']} {business['pincode']}"
                    ),
                    "show_full_address": True,
                    "links": [
                        {"label": "Instagram", "url": f"https://instagram.com/{link_host}"},
                        {"label": "Google Maps", "url": "https://maps.google.com/?q=shop"},
                    ],
                    "order_notes": ["Orders confirmed on WhatsApp", "Cash and UPI accepted"],
                },
                "finance": (
                    {
                        "gst_enabled": True,
                        "gstin": "27AAPFU0939F1ZV",
                        "legal_name": business["name"],
                        "state_code": "27",
                        "upi_id": f"{link_host}@okaxis",
                        "upi_payee_name": business["name"],
                    }
                    if business["gst"]
                    else {"gst_enabled": False, "upi_id": f"{link_host}@okaxis"}
                ),
            },
        ),
        "settings",
    )

    # ---- catalog ---------------------------------------------------------
    created_items: list[dict] = []
    for category, entries in business["catalog"].items():
        category_row = check(
            await client.post(
                f"{API}/m/{merchant_id}/catalog/categories",
                headers=headers,
                json={"name": category},
            ),
            "category",
        )
        for entry in entries:
            name, price = entry[0], entry[1]
            axis = entry[2] if len(entry) > 2 else None
            minutes = entry[3] if len(entry) > 3 else None
            variants: list[dict] = []
            variant_options: list[dict] = []
            if axis:
                axis_name, choices, step = axis
                variant_options = [{"name": axis_name, "values": choices}]
                variants = [
                    {
                        "option1": choice,
                        "price_paise": (price + index * step) * 100,
                        "is_active": True,
                        "sort_order": index,
                    }
                    for index, choice in enumerate(choices)
                ]
            item = check(
                await client.post(
                    f"{API}/m/{merchant_id}/catalog/items",
                    headers=headers,
                    json={
                        "name": name,
                        "category_id": category_row["id"],
                        "visibility": "public",
                        "item_type": "service" if minutes else "physical",
                        "pricing_mode": "fixed",
                        "billing_cycle": "one_time",
                        "scheduling_mode": "exact_slot" if minutes else "none",
                        "duration_mins": minutes,
                        "min_order_qty": 1,
                        "qty_step": 1,
                        "base_price_paise": price * 100,
                        "track_stock": rng.random() < 0.4 and not minutes,
                        "stock_qty": rng.randint(10, 120) if not minutes else None,
                        "is_out_of_stock": False,
                        "buffer_mins": 0,
                        "max_bookings_per_slot": 1,
                        "is_tax_inclusive": True,
                        "tax_rate_bps": 500 if business["gst"] else None,
                        "hsn_sac_code": "9997" if business["gst"] else None,
                        "variant_options": variant_options,
                        "variants": variants,
                        "media": [],
                    },
                ),
                f"item {name}",
            )
            created_items.append(item)

    # ---- customers -------------------------------------------------------
    customers: list[dict] = []
    for name in business["customers"]:
        phone = f"+9198{rng.randint(10_000_000, 99_999_999)}"
        row = check(
            await client.post(
                f"{API}/m/{merchant_id}/customers",
                headers=headers,
                json={
                    "name": name,
                    "phone": phone,
                    "city": business["city"],
                    "state": business["state"],
                    "country": "India",
                    "pincode": business["pincode"],
                    "address_line1": f"{rng.randint(1, 90)}, {business['area']}",
                    "locality": business["area"],
                    "lifecycle_status": "active",
                },
            ),
            f"customer {name}",
        )
        customers.append(row)

    # ---- orders + payments ----------------------------------------------
    order_ids: list[str] = []
    payment_plans = ["completed", "completed", "paid_active", "partial", "requested", "declined", "canceled"]
    for _ in range(rng.randint(8, 14)):
        plan = rng.choice(payment_plans)
        orderable = [item for item in created_items if item.get("scheduling_mode") == "none"]
        orderable = orderable or created_items
        picked = rng.sample(orderable, k=min(len(orderable), rng.randint(1, 3)))
        customer = rng.choice(customers) if customers and rng.random() < 0.75 else None
        order = check(
            await client.post(
                f"{API}/m/{merchant_id}/orders",
                headers=headers,
                json={
                    "buyer_name": customer["name"] if customer else None,
                    "buyer_phone": customer["phone"] if customer else None,
                    "lines": [
                        {
                            "catalog_item_id": item["id"],
                            "qty": rng.randint(1, 4),
                            "item_type": "physical",
                            "line_discount_paise": 0,
                            "scheduling_mode": "none",
                        }
                        for item in picked
                    ],
                    "discount_type": "none",
                    "discount_value": 0,
                    "customer_note": rng.choice(
                        [None, "Please deliver after 6 pm", "Call before coming", "Extra spicy please"]
                    ),
                    "confirmed": plan not in {"requested", "declined"},
                },
            ),
            "order",
        )
        order_id = order["id"]
        order_ids.append(order_id)
        total_paise = int(order["grand_total_paise"])

        async def act(
            action: str, reason: str | None = None, _order_id: str = order_id
        ) -> None:
            check(
                await client.post(
                    f"{API}/m/{merchant_id}/orders/{_order_id}/actions/{action}",
                    headers=headers,
                    json={"reason": reason},
                ),
                f"action {action}",
            )

        if plan == "declined":
            await act("decline", "Item not available")
        elif plan == "canceled":
            await act("cancel")
        elif plan in {"completed", "paid_active"}:
            await act("start")
            if plan == "completed":
                await act("complete")
            check(
                await client.post(
                    f"{API}/m/{merchant_id}/orders/{order_id}/payments",
                    headers=headers,
                    json={
                        "amount_paise": total_paise,
                        "payment_mode": rng.choice(["cash", "upi", "card"]),
                        "direction": "inflow",
                        "verified": True,
                    },
                ),
                "payment",
            )
        elif plan == "partial":
            check(
                await client.post(
                    f"{API}/m/{merchant_id}/orders/{order_id}/payments",
                    headers=headers,
                    json={
                        "amount_paise": max(1, total_paise // 2),
                        "payment_mode": "cash",
                        "direction": "inflow",
                        "verified": True,
                    },
                ),
                "partial payment",
            )

    # ---- khata ledger entries --------------------------------------------
    ledger_ids: list[str] = []
    for customer in customers:
        for _ in range(rng.randint(0, 3)):
            kind = rng.choice(["you_gave", "you_got"])
            entry = check(
                await client.post(
                    f"{API}/m/{merchant_id}/customers/{customer['id']}/ledger",
                    headers=headers,
                    json={
                        "kind": kind,
                        "amount_paise": rng.choice([10000, 25000, 50000, 120000]),
                        "payment_mode": "cash" if kind == "you_got" else None,
                        "note": "Demo history" if kind == "you_gave" else None,
                    },
                ),
                "ledger entry",
            )
            ledger_ids.append(entry["id"])

    # ---- money diary -----------------------------------------------------
    money_ids: list[str] = []
    for _ in range(rng.randint(4, 7)):
        row = check(
            await client.post(
                f"{API}/m/{merchant_id}/money/entries",
                headers=headers,
                json={
                    "entry_type": "expense",
                    "amount_paise": rng.choice([20000, 45000, 80000, 150000]),
                    "payment_mode": rng.choice(["cash", "upi"]),
                    "party_name": rng.choice(business["expenses"]),
                },
            ),
            "money entry",
        )
        money_ids.append(row["id"])

    # ---- tasks -----------------------------------------------------------
    task_ids: list[str] = []
    for title, due_offset, priority in [
        ("Call wholesaler for new stock", 1, "high"),
        ("Collect pending payment", 3, "normal"),
        ("File GST summary", 10, "normal"),
    ]:
        row = check(
            await client.post(
                f"{API}/m/{merchant_id}/tasks",
                headers=headers,
                json={
                    "title": title,
                    "priority": priority,
                    "due_date": (date.today() + timedelta(days=due_offset)).isoformat(),
                    "repeat_cycle": "none",
                },
            ),
            "task",
        )
        task_ids.append(row["id"])

    # ---- optional: exercise the rest of the product ----------------------
    if business.get("full"):
        await seed_full_features(
            client, headers, merchant_id, business["slug"], created_items, customers, order_ids
        )

    # ---- backdate everything ---------------------------------------------
    age = business["age_days"]
    await db.execute("SET session_replication_role = replica")
    for order_id in order_ids:
        days = rng.randint(2, age)
        await shift(db, "orders", "id", order_id, days)
        await shift(db, "order_items", "order_id", order_id, days)
        await shift(db, "order_payments", "order_id", order_id, days)
    for order_id in ledger_ids:
        await shift(db, "customer_ledger_entries", "id", order_id, rng.randint(2, age))
    for customer in customers:
        await shift(db, "customers", "id", customer["id"], rng.randint(2, age))
    for item in created_items:
        await shift(db, "catalog_items", "id", item["id"], rng.randint(2, age))
    for money_id in money_ids:
        await shift(db, "money_entries", "id", money_id, rng.randint(1, age))
    for task_id in task_ids:
        await shift(db, "tasks", "id", task_id, rng.randint(0, min(age, 30)))

    await db.execute(
        """
        UPDATE customers c
        SET last_activity_at = GREATEST(
            c.last_activity_at,
            COALESCE((SELECT MAX(o.created_at) FROM orders o WHERE o.customer_id = c.id),
                     c.last_activity_at)
        )
        WHERE c.merchant_id = %s
        """,
        (merchant_id,),
    )

    plan_code, interval, status = business["plan"]
    await db.execute(
        """
        UPDATE merchant_subscriptions
        SET plan_code = %s, billing_interval = %s, status = %s,
            trial_ends_at = now() - make_interval(days => %s),
            current_period_start = now() - interval '20 days',
            current_period_end = now() + interval '10 days'
        WHERE merchant_id = %s
        """,
        (plan_code, interval, status, max(age - 90, 1), merchant_id),
    )
    await db.execute("SET session_replication_role = origin")
    return (
        f"seeded: {business['slug']} ({len(created_items)} items, "
        f"{len(customers)} customers, {len(order_ids)} orders, plan {plan_code})"
    )


async def attempt(label: str, call):
    """Run one optional feature; a demo seed should never die halfway."""
    try:
        return await call()
    except Exception as exc:  # noqa: BLE001 - keep seeding the other features
        print(f"  ! skipped {label}: {exc}")
        return None


async def send(request, what: str):
    """Await an httpx request, then validate it (usable inside attempt lambdas)."""
    return check(await request, what)


async def seed_full_features(
    client: httpx.AsyncClient,
    headers: dict[str, str],
    merchant_id: str,
    slug: str,
    items: list[dict],
    customers: list[dict],
    order_ids: list[str],
) -> None:
    """One shop that touches everything: add-ons, digital goods, stock,
    invoice, recurring bill, storefront order with a UPI claim, and staff."""

    group = await attempt(
        "add-on group",
        lambda: send(
            client.post(
                f"{API}/m/{merchant_id}/catalog/modifier-groups",
                headers=headers,
                json={
                    "name": "Add-ons",
                    "selection_type": "multiple",
                    "is_required": False,
                    "min_select": 0,
                    "max_select": 2,
                    "options": [
                        {"label": "Gift wrap", "price_delta_paise": 3000, "sort_order": 0},
                        {"label": "Express delivery", "price_delta_paise": 5000, "sort_order": 1},
                    ],
                },
            ),
            "modifier group",
        ),
    )
    if group:
        await attempt(
            "item with add-ons",
            lambda: send(
                client.post(
                    f"{API}/m/{merchant_id}/catalog/items",
                    headers=headers,
                    json={
                        "name": "Celebration Gift Box",
                        "visibility": "public",
                        "item_type": "physical",
                        "pricing_mode": "fixed",
                        "billing_cycle": "one_time",
                        "min_order_qty": 1,
                        "qty_step": 1,
                        "base_price_paise": 49900,
                        "is_tax_inclusive": True,
                        "modifier_group_ids": [group["id"]],
                        "media": [],
                    },
                ),
                "add-on item",
            ),
        )

    await attempt(
        "digital item",
        lambda: send(
            client.post(
                f"{API}/m/{merchant_id}/catalog/items",
                headers=headers,
                json={
                    "name": "Digital Menu Card Template",
                    "visibility": "public",
                    "item_type": "digital",
                    "pricing_mode": "fixed",
                    "billing_cycle": "one_time",
                    "min_order_qty": 1,
                    "qty_step": 1,
                    "base_price_paise": 19900,
                    "is_tax_inclusive": True,
                    "digital_delivery_type": "external_link",
                    "digital_delivery_url": "https://example.com/menu-template.pdf",
                    "digital_instructions": "The download link unlocks after payment.",
                    "media": [],
                },
            ),
            "digital item",
        ),
    )

    tracked = next((row for row in items if row.get("track_stock")), items[0] if items else None)
    if tracked:
        stock_body: dict = {"delta_qty": -2, "reason": "manual_adjustment"}
        if tracked.get("variants"):
            stock_body["variant_id"] = tracked["variants"][0]["id"]
        await attempt(
            "stock adjustment",
            lambda body=stock_body: send(
                client.post(
                    f"{API}/m/{merchant_id}/catalog/items/{tracked['id']}/stock",
                    headers=headers,
                    json=body,
                ),
                "stock",
            ),
        )

    completed = None
    for order_id in order_ids:
        detail = await attempt(
            "order detail",
            lambda oid=order_id: send(
                client.get(f"{API}/m/{merchant_id}/orders/{oid}", headers=headers), "detail"
            ),
        )
        if detail and detail.get("order_status") == "completed":
            completed = order_id
            break
    if completed:
        await attempt(
            "finalize invoice",
            lambda: send(
                client.post(
                    f"{API}/m/{merchant_id}/orders/{completed}/invoice",
                    headers=headers,
                    json={"is_gst_invoice": False},
                ),
                "invoice",
            ),
        )

    if customers:
        await attempt(
            "recurring plan",
            lambda: send(
                client.post(
                    f"{API}/m/{merchant_id}/recurring-plans",
                    headers=headers,
                    json={
                        "customer_id": customers[0]["id"],
                        "title": "Monthly grocery box",
                        "billing_cycle": "monthly",
                        "qty": 1,
                        "unit_price_paise": 120000,
                        "next_due_date": (date.today() + timedelta(days=5)).isoformat()
                        + "T09:00:00",
                    },
                ),
                "recurring plan",
            ),
        )

    await attempt(
        "money categories",
        lambda: send(
            client.post(f"{API}/m/{merchant_id}/money/categories/seed", headers=headers, json={}),
            "money categories",
        ),
    )

    # Storefront order -> customer claims UPI payment -> merchant verifies it.
    public = check(await client.get(f"{API}/public/s/{slug}"), "public storefront")
    sellable = next(
        (
            row
            for row in public.get("items", [])
            if row.get("scheduling_mode") == "none"
            and row.get("availability_badge") != "out_of_stock"
        ),
        None,
    )
    if sellable:
        sent = await attempt(
            "storefront order",
            lambda: send(
                client.post(
                    f"{API}/public/s/{slug}/orders",
                    json={
                        "buyer_name": "Anita Storefront",
                        "buyer_phone": "+919999000111",
                        "lines": [{"item_id": sellable["id"], "qty": 1}],
                    },
                ),
                "storefront order",
            ),
        )
        if sent:
            token = str(sent.get("tracking_url", "")).rstrip("/").split("/")[-1]
            tracked = await attempt(
                "tracked order",
                lambda: send(client.get(f"{API}/public/o/{token}"), "tracked order"),
            )
            due = int((tracked or {}).get("balance_due_paise") or 0)
            if due > 0:
                await attempt(
                    "payment claim",
                    lambda: send(
                        client.post(
                            f"{API}/public/o/{token}/claim",
                            json={
                                "amount_paise": due,
                                "payment_mode": "upi",
                                "utr_reference": "DEMO12345678",
                            },
                        ),
                        "claim",
                    ),
                )
                found = await attempt(
                    "find claimed order",
                    lambda: send(
                        client.get(
                            f"{API}/m/{merchant_id}/orders",
                            headers=headers,
                            params={"q": str(sent.get("order_number"))},
                        ),
                        "find order",
                    ),
                )
                order_id = ((found or {}).get("items") or [{}])[0].get("id")
                if order_id:
                    detail = await attempt(
                        "claimed detail",
                        lambda: send(
                            client.get(
                                f"{API}/m/{merchant_id}/orders/{order_id}", headers=headers
                            ),
                            "detail",
                        ),
                    )
                    claimed = [
                        row
                        for row in (detail or {}).get("payments", [])
                        if row.get("status") == "claimed"
                    ]
                    if claimed:
                        await attempt(
                            "verify claim",
                            lambda: send(
                                client.post(
                                    f"{API}/m/{merchant_id}/orders/{order_id}/payments/{claimed[0]['id']}/verify",
                                    headers=headers,
                                    json={},
                                ),
                                "verify",
                            ),
                        )

    # Staff: invite by link, then accept as a second user.
    invite = await attempt(
        "team invite",
        lambda: send(
            client.post(
                f"{API}/m/{merchant_id}/team/invites",
                headers=headers,
                json={"role": "staff", "invitee_label": "Counter helper"},
            ),
            "invite",
        ),
    )
    if invite:
        helper_token = await sign_in(
            client, f"helper.{slug}@demo.mystore.dev", "Counter Helper"
        )
        await attempt(
            "accept invite",
            lambda: send(
                client.post(
                    f"{API}/invites/{invite['raw_token']}/accept",
                    headers=auth_header(helper_token),
                    json={},
                ),
                "accept invite",
            ),
        )


async def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--reset", action="store_true", help="delete demo shops first")
    args = parser.parse_args()

    async with await psycopg.AsyncConnection.connect(DSN, autocommit=True) as db:
        if args.reset:
            # Append-only triggers block cascades and SET NULL updates, so the
            # dev reset runs with user triggers disabled, then cleans up the
            # rows those triggers would normally have cascaded.
            await db.execute("SET session_replication_role = replica")
            await db.execute("DELETE FROM merchants WHERE slug LIKE 'demo-%'")
            await db.execute(
                "UPDATE customer_ledger_entries SET created_by = NULL "
                "WHERE created_by IN (SELECT id FROM users "
                "WHERE primary_email LIKE '%%@demo.mystore.dev')"
            )
            await db.execute(
                "DELETE FROM users WHERE primary_email LIKE '%%@demo.mystore.dev'"
            )
            await db.execute(
                "DELETE FROM user_identities WHERE user_id NOT IN (SELECT id FROM users)"
            )
            await db.execute(
                "DELETE FROM user_sessions WHERE user_id NOT IN (SELECT id FROM users)"
            )
            await db.execute("SET session_replication_role = origin")
            print("demo shops removed")

        async with app.router.lifespan_context(app):
            transport = httpx.ASGITransport(app=app)
            async with httpx.AsyncClient(
                transport=transport, base_url="http://seed.local"
            ) as client:
                for business in BUSINESSES:
                    print(await seed_business(client, db, business))

    print("\nDemo logins (password: DemoPass123!):")
    for business in BUSINESSES:
        print(f"  {business['email']:<28} {business['name']}")


if __name__ == "__main__":
    asyncio.run(main())
