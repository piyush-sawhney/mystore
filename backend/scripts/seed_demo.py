"""Seed a spread of demo shops with 3 months to 3 years of history.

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
import html
import itertools
import os
import random
import re
import shutil
import traceback
from datetime import date, datetime, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

import httpx
import psycopg
from psycopg import sql
from psycopg.rows import dict_row

from app.config import get_settings
from app.main import app
from app.worker.jobs.usage import refresh_usage_snapshots

PASSWORD = "DemoPass123!"  # noqa: S105 - demo accounts only
DSN = os.environ.get(
    "SEED_SUPERUSER_DSN", "postgresql://postgres:postgres@localhost:55432/mystore"
)
API = "/api/v1"
rng = random.Random(42)  # noqa: S311 - reproducible demo data, not crypto

# Short, merchant-written descriptions by catalog category. Used when an item
# does not define its own, so the storefront's description line is exercised.
CATEGORY_NOTES: dict[str, str] = {
    "Staples": "Weighed fresh - everyday staples for the kitchen.",
    "Snacks": "Crisp, fresh and ready to eat.",
    "Dairy": "Chilled and fresh from today's stock.",
    "Cakes": "Baked to order - eggless on request.",
    "Breads": "Baked fresh every morning.",
    "Cookies": "Small-batch, crunchy cookies.",
    "Stitching": "Neat stitching, measured to fit.",
    "Alteration": "Quick, careful alterations.",
    "Repairs": "Diagnosed first, quoted honestly.",
    "Accessories": "Useful add-ons to go with it.",
    "Meals": "Home-style meals, cooked fresh.",
    "Extras": "Small extras to round off your order.",
    "Hair": "Cut and styled by our team.",
    "Bridal": "Bridal grooming by appointment.",
    "School": "Everyday school essentials.",
    "Office": "Desk and office essentials.",
    "Consultations": "One-on-one, unhurried consultation.",
    "Services": "Handled with care.",
    "Remedies": "Curated, explained before use.",
    "Promotions": "Reach the right audience.",
    "Packages": "Bundled for better value.",
    "Nails": "Nail care and art, hygiene first.",
    "Mehendi": "Bridal and party mehendi.",
    "Sessions": "Relaxing, guided sessions.",
    "Grocery": "Everyday groceries for the home.",
    "Household": "Everyday cleaning and home essentials.",
    "Gifts": "Ready to gift - wrapping on request.",
    "Home care": "Keeps the home clean and fresh.",
    "Personal care": "Daily personal-care basics.",
    "Drinks": "Fresh, chilled and made to order.",
    "Herbs": "Fresh herbs, picked this morning.",
    "Baby care": "Gentle everyday care for little ones.",
    "Diagnostics": "Quick checks at the clinic.",
    "Pooja": "Samagri and rituals, arranged by our pandit.",
    "Skin": "Clean-up and care for every skin type.",
    "Vegetables": "Fresh from the mandi today.",
    "Fruits": "Seasonal, hand-picked fruit.",
    "Chai & Coffee": "Brewed fresh at the counter.",
    "Medicines": "Genuine medicines from authorised distributors.",
    "Wellness": "Wellness essentials for the family.",
    "Kurtas": "Comfortable cotton, in every size.",
    "T-Shirts": "Soft cotton tees.",
    "Electrical": "Fittings and repair for the home.",
    "Hardware": "Hardware for every job.",
    "Wash & Fold": "Washed, dried and folded.",
    "Dry Clean": "Gentle dry cleaning.",
    "Express": "Same-day express care.",
    "Classes": "Small batches, personal attention.",
    "Test Series": "Practice tests with feedback.",
}

# ---------------------------------------------------------------------------
# Demo shop definitions.
#
# A catalog entry is either a tuple
#   (name, price_rupees, axis?, minutes?, recurring?)
# where axis is (group name, choices, extra rupees per step), or a dict made by
# `item(...)` for richer rows: several option groups, add-ons, stock, MRP, ...
# ---------------------------------------------------------------------------


def addon(
    name: str,
    options: list[tuple[str, int]],
    *,
    required: bool = False,
    max_select: int | None = None,
) -> dict:
    """One option group a customer picks from: a required choice or extras."""
    single = max_select == 1
    return {
        "name": name,
        "selection_type": "single" if single else "multiple",
        "is_required": required,
        "min_select": 1 if required else 0,
        "max_select": max_select if max_select is not None else (1 if single else len(options)),
        "options": options,
    }


def item(
    name: str,
    price: int,
    *,
    axis: tuple | None = None,
    axes: list[tuple] | None = None,
    mins: int | None = None,
    unit: str | None = None,
    mods: list[dict] | None = None,
    stock: bool | None = None,
    recurring: str | None = None,
    window: bool = False,
    capacity: int | None = None,
    mrp: int | None = None,
) -> dict:
    """A catalog row: rupee price, option groups, add-ons and booking details."""
    return {
        "name": name,
        "price": price,
        "mrp": mrp,
        "axes": axes if axes is not None else ([axis] if axis else []),
        "minutes": mins,
        "unit_label": unit,
        "modifiers": mods or [],
        "track_inventory": stock,
        "recurring": recurring,
        "window": window,
        "daily_capacity": capacity,
    }


DELIVERY = addon("Delivery", [("Home delivery", 20), ("Express delivery", 40)])
GIFT_WRAP = addon("Gift wrap", [("Standard", 20), ("Premium", 40)], max_select=1)
PREP = addon("Prep", [("Cleaned & cut", 10), ("Home delivery", 20)], max_select=2)

BUSINESSES: list[dict] = [
    # ---- grocery and general stores --------------------------------------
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
        "plan": ("base_yr_v1", "yearly", "active"),
        "tagline": "Fresh stock daily - home delivery in Kothrud",
        "catalog": {
            "Staples": [
                item(
                    "Basmati Rice",
                    120,
                    axis=("Weight", ["1 kg", "5 kg", "10 kg"], 480),
                    unit="kg",
                    stock=True,
                    mods=[DELIVERY],
                ),
                item("Toor Dal", 80, axis=("Weight", ["500 g", "1 kg"], 80), unit="kg", stock=True),
                item("Sugar", 45, axis=("Weight", ["1 kg", "5 kg"], 180), unit="kg"),
                ("Salt 1 kg", 20),
                item("Sunflower Oil", 140, axis=("Pack", ["1 L", "5 L"], 560), unit="L", mrp=160),
                item("Atta", 275, axis=("Weight", ["5 kg", "10 kg"], 275), unit="kg"),
            ],
            "Snacks": [
                ("Parle-G Biscuit", 10),
                item("Namkeen Mixture", 80, axis=("Weight", ["250 g", "500 g"], 80)),
                ("Kurkure Masala Munch", 20),
                ("Good Day Cashew", 35),
            ],
            "Dairy": [
                ("Amul Milk 500 ml", 30),
                ("Amul Butter 100 g", 65),
                ("Paneer 200 g", 90),
                ("Curd 500 g", 30),
            ],
            "Household": [
                ("Surf Excel 1 kg", 110),
                ("Vim Dishwash Bar", 20),
                ("Harpic 500 ml", 95),
                ("Garbage Bags 30 pc", 70),
            ],
            "Personal care": [
                ("Colgate 100 g", 60),
                item("Dove Soap", 45, axis=("Pack", ["Single", "Pack of 3"], 90)),
                ("Clinic Plus Shampoo 175 ml", 85),
            ],
        },
        "customers": [
            "Asha Devi",
            "Vikram Patil",
            "Sunita Joshi",
            "Imran Shaikh",
            "Ganesh Kale",
            "Neha Kulkarni",
            "Ravi Chavan",
            "Meenal Deshpande",
        ],
        "expenses": ["Shop rent", "Wholesale stock", "Electricity bill"],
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
        "plan": ("base_yr_v1", "yearly", "active"),
        "full": True,
        "tagline": "Everything for the home - open 9 am to 9 pm",
        "catalog": {
            "Grocery": [
                ("Atta 5 kg", 260),
                item("Sunflower Oil", 145, axis=("Pack", ["1 L", "5 L"], 580)),
                ("Rice 1 kg", 55),
                ("Sugar 1 kg", 45),
                ("Toor Dal 1 kg", 160),
                ("Tata Tea 250 g", 130),
            ],
            "Home care": [
                ("Detergent 1 kg", 110),
                ("Floor Cleaner 1 L", 99),
                ("Dishwash Gel 500 ml", 45),
            ],
            "Personal care": [
                item("Soap", 35, axis=("Pack", ["Single", "Pack of 4"], 105)),
                ("Shampoo 180 ml", 180),
                ("Toothpaste 100 g", 95),
            ],
            "Snacks": [
                ("Lays Classic Salted", 20),
                ("Good Day Biscuit", 30),
                item("Festive Sweet Box", 450, mods=[GIFT_WRAP]),
            ],
        },
        "customers": [
            "Nitin Verma",
            "Preeti Saxena",
            "Amit Chauhan",
            "Ritu Bansal",
            "Sameer Khan",
            "Kavita Joshi",
            "Rohit Sethi",
            "Anjali Mathur",
            "Deepak Yadav",
        ],
        "expenses": ["Stock purchase", "Shop rent", "Staff salary"],
    },
    {
        "slug": "demo-vegetables",
        "email": "vegetables@demo.mystore.dev",
        "owner": "Sunil Yadav",
        "name": "Yadav Fruit & Vegetable Cart",
        "whatsapp": "+919812300001",
        "area": "Vashi",
        "city": "Navi Mumbai",
        "state": "Maharashtra",
        "pincode": "400703",
        "gst": False,
        "age_days": 260,
        "plan": ("micro_free", "free", "downgraded"),
        "tagline": "Fresh sabzi and fruit, delivered to your society",
        "catalog": {
            "Vegetables": [
                item("Tomato", 40, axis=("Weight", ["500 g", "1 kg"], 40), unit="kg", mods=[PREP]),
                item("Onion", 35, axis=("Weight", ["1 kg", "5 kg"], 140), unit="kg"),
                item("Potato", 30, axis=("Weight", ["1 kg", "2 kg"], 30), unit="kg"),
                ("Spinach (Palak)", 20),
                ("Brinjal", 30, ("Weight", ["500 g", "1 kg"], 30)),
                ("Green Chilli 100 g", 10),
            ],
            "Fruits": [
                item("Banana", 50, axis=("Pack", ["6", "12"], 50), mods=[PREP]),
                item("Shimla Apple", 120, axis=("Weight", ["500 g", "1 kg"], 120), unit="kg"),
                item("Alphonso Mango", 150, axis=("Weight", ["1 kg", "2 kg"], 150), unit="kg"),
            ],
            "Herbs": [
                ("Coriander Bunch", 10),
                ("Mint Bunch", 10),
                ("Curry Leaves", 10),
            ],
        },
        "customers": [
            "Sneha Pawar",
            "Rakesh Gupta",
            "Fatima Ansari",
            "Aniket Patil",
            "Sushma Nair",
            "Vijay Kadam",
        ],
        "expenses": ["Mandi purchase", "Cart rent", "Ice and crates"],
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
        "plan": ("micro_free", "free", "downgraded"),
        "tagline": "School and office supplies",
        "catalog": {
            "School": [
                ("Classmate Notebook", 60),
                item("Gel Pen", 15, axis=("Pack", ["Single", "Pack of 10"], 135)),
                ("Pencil Box", 120),
                ("Geometry Box", 90),
            ],
            "Office": [
                ("A4 Paper Ream", 280),
                ("Stapler", 120),
                ("File Folder", 40),
            ],
            "Gifts": [
                item("Gift Wrapping Paper", 20, mods=[GIFT_WRAP]),
                ("Greeting Card", 30),
            ],
        },
        "customers": ["Manish Agrawal", "Sonal Bansal", "Pooja Jain", "Rahul Soni"],
        "expenses": ["Paper supplier", "Shop rent"],
    },
    {
        "slug": "demo-hardware",
        "email": "hardware@demo.mystore.dev",
        "owner": "Mahesh Gupta",
        "name": "Kumar Hardware & Electricals",
        "whatsapp": "+919812300005",
        "area": "Sadar Bazaar",
        "city": "Kanpur",
        "state": "Uttar Pradesh",
        "pincode": "208001",
        "gst": True,
        "age_days": 1400,
        "plan": ("micro_free", "free", "downgraded"),
        "tagline": "Pipes, fittings, wiring and repair visits",
        "catalog": {
            "Electrical": [
                ("LED Bulb 9W", 90),
                ("Extension Board", 250),
                item("Switch Socket", 45, axis=("Pack", ["Single", "Pack of 5"], 180)),
                ("LED Bulb 15W", 140),
            ],
            "Hardware": [
                item("PVC Pipe 1 inch", 120, axis=("Length", ["1 m", "3 m"], 240)),
                item("Door Hinge", 40, axis=("Pack", ["1", "4"], 120)),
                item("Wood Screws", 60, axis=("Pack", ["10", "50"], 120)),
                ("Claw Hammer", 250),
            ],
            "Services": [
                item(
                    "Wiring Visit",
                    200,
                    mins=60,
                    mods=[
                        addon(
                            "Service add-ons",
                            [("Material included", 150), ("Extra point", 100)],
                            max_select=2,
                        )
                    ],
                ),
                ("Fan Installation", 150, None, 30),
            ],
        },
        "customers": [
            "Ramesh Chandra",
            "Anita Singh",
            "Vivek Tiwari",
            "Suresh Pandey",
            "Neeraj Mishra",
        ],
        "expenses": ["Supplier payment", "Shop rent", "Transport"],
    },
    # ---- food and drink --------------------------------------------------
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
        "plan": ("base_qtr_v1", "quarterly", "active"),
        "tagline": "Eggless cakes, fresh bread, custom orders",
        "catalog": {
            "Cakes": [
                item(
                    "Chocolate Truffle",
                    650,
                    axis=("Weight", ["500 g", "1 kg"], 550),
                    mrp=700,
                    mods=[
                        addon(
                            "Cake add-ons",
                            [
                                ("Candles", 10),
                                ("Knife & plates", 15),
                                ("Message on cake", 25),
                                ("Gift box", 40),
                            ],
                            max_select=3,
                        )
                    ],
                ),
                item("Fresh Cream Vanilla", 550, axis=("Weight", ["500 g", "1 kg"], 450)),
                item("Red Velvet Cake", 750, axis=("Weight", ["500 g", "1 kg"], 600)),
                item("Black Forest Cake", 700, axis=("Weight", ["500 g", "1 kg"], 550)),
            ],
            "Breads": [
                ("Sourdough Loaf", 180),
                ("Multigrain Bread", 90),
                item("Burger Buns", 40, axis=("Pack", ["4", "6"], 20)),
            ],
            "Cookies": [
                ("Butter Cookies 250 g", 160),
                ("Choco Chip Cookies 250 g", 200),
                item("Gift Cookie Tin", 350, mods=[GIFT_WRAP]),
            ],
            "Custom Orders": [
                item(
                    "Custom Photo Cake",
                    1200,
                    window=True,
                    capacity=5,
                    mods=[
                        addon(
                            "Flavour",
                            [("Chocolate", 0), ("Vanilla", 0), ("Red Velvet", 50)],
                            required=True,
                            max_select=1,
                        ),
                        GIFT_WRAP,
                    ],
                ),
            ],
        },
        "customers": [
            "Riya Kapoor",
            "Aarav Mehta",
            "Neha Kulkarni",
            "Sanjay Rao",
            "Priya Nair",
            "Fatima Merchant",
            "Dinesh Shetty",
        ],
        "expenses": ["Flour and butter", "Oven repair", "Packaging"],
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
        "plan": ("base_qtr_v1", "quarterly", "active"),
        "tagline": "Home-style lunch and dinner subscriptions",
        "catalog": {
            "Meals": [
                item(
                    "Veg Thali",
                    120,
                    mods=[
                        addon(
                            "Thali preferences",
                            [("Extra spicy", 0), ("No onion garlic", 10), ("Extra sabzi", 25)],
                            max_select=2,
                        )
                    ],
                ),
                ("Dal Rice Combo", 90),
                item("Monthly Lunch Plan", 2600, recurring="monthly"),
            ],
            "Extras": [
                item("Extra Roti", 10, axis=("Count", ["2", "4"], 10)),
                ("Sweet of the Day", 40),
                ("Papad", 10),
            ],
            "Drinks": [
                ("Masala Chaas", 15),
                ("Aam Panna", 30),
            ],
        },
        "customers": [
            "Pooja Pawar",
            "Sachin More",
            "Ritu Agarwal",
            "Sameer Kulkarni",
            "Vaishali Patil",
            "Nitin Sonawane",
        ],
        "expenses": ["Vegetables", "Gas cylinder", "Delivery fuel"],
    },
    {
        "slug": "demo-chai",
        "email": "chai@demo.mystore.dev",
        "owner": "Ravi Mishra",
        "name": "Kulhad Chai Corner",
        "whatsapp": "+919812300002",
        "area": "Gomti Nagar",
        "city": "Lucknow",
        "state": "Uttar Pradesh",
        "pincode": "226010",
        "gst": False,
        "age_days": 430,
        "plan": ("base_qtr_v1", "quarterly", "active"),
        "tagline": "Kulhad chai, filter coffee and hot snacks",
        "catalog": {
            "Chai & Coffee": [
                item(
                    "Masala Chai",
                    15,
                    mods=[
                        addon(
                            "Sugar",
                            [("Normal", 0), ("Less", 0), ("No sugar", 0)],
                            required=True,
                            max_select=1,
                        ),
                        addon("Add-ons", [("Extra ginger", 5), ("Elaichi", 5)], max_select=2),
                    ],
                ),
                ("Filter Coffee", 25),
                ("Kulhad Chai", 20),
                ("Cold Coffee", 40),
            ],
            "Snacks": [
                item(
                    "Samosa",
                    15,
                    mods=[addon("Snack add-ons", [("Extra chutney", 5), ("Green chilli", 0)], max_select=1)],
                ),
                ("Vada Pav", 20),
                ("Biscuit", 10),
                ("Bun Maska", 25),
            ],
        },
        "customers": [
            "Amit Srivastava",
            "Nisha Tiwari",
            "Deepak Yadav",
            "Rekha Pandey",
            "Gaurav Singh",
        ],
        "expenses": ["Milk", "Tea leaves", "Gas cylinder"],
    },
    # ---- services --------------------------------------------------------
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
        "plan": ("trial_90_plus_90", "free", "trialing"),
        "tagline": "Stitching, alterations, blouse work",
        "catalog": {
            "Stitching": [
                item(
                    "Shirt Stitching",
                    450,
                    mods=[
                        addon(
                            "Add-ons",
                            [("Express (24 h)", 100), ("Pickup & drop", 50), ("Matching buttons", 30)],
                            max_select=2,
                        )
                    ],
                ),
                ("Trouser Stitching", 550),
                item("Blouse Stitching", 700, axis=("Size", ["32", "34", "36", "38"], 60)),
                ("Kurta Stitching", 600),
                ("Suit Stitching", 1500),
            ],
            "Alteration": [
                ("Trouser Hemming", 120),
                ("Zip Replacement", 150),
                ("Waist Adjustment", 200),
            ],
        },
        "customers": [
            "Kavita Singh",
            "Rohit Verma",
            "Anjali Gupta",
            "Shabana Ansari",
            "Deepak Bansal",
        ],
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
        "plan": ("micro_free", "free", "downgraded"),
        "tagline": "Screen repair while you wait",
        "catalog": {
            "Repairs": [
                item(
                    "Screen Replacement",
                    1500,
                    axis=("Model", ["Android", "iPhone"], 2500),
                    mods=[
                        addon(
                            "Repair add-ons",
                            [("Same-day service", 200), ("Screen guard fitted", 100), ("Old parts returned", 0)],
                            max_select=2,
                        )
                    ],
                ),
                ("Battery Replacement", 800),
                ("Charging Port Repair", 600),
                ("Water Damage Cleaning", 1200),
            ],
            "Accessories": [
                ("Tempered Glass", 150),
                ("Fast Charger", 450),
                ("Back Cover", 250),
                ("Wireless Earbuds", 799),
            ],
        },
        "customers": [
            "Deepak Sharma",
            "Fatima Sheikh",
            "Arjun Yadav",
            "Meena Jain",
            "Vikram Rathore",
            "Suman Choudhary",
        ],
        "expenses": ["Spare parts", "Shop rent"],
    },
    {
        "slug": "demo-laundry",
        "email": "laundry@demo.mystore.dev",
        "owner": "Joseph Thomas",
        "name": "Fresh Fold Laundry",
        "whatsapp": "+919812300006",
        "area": "Kalyan Nagar",
        "city": "Bengaluru",
        "state": "Karnataka",
        "pincode": "560043",
        "gst": False,
        "age_days": 300,
        "plan": ("trial_90_plus_90", "free", "trialing"),
        "tagline": "Wash, fold and dry clean with pickup",
        "catalog": {
            "Wash & Fold": [
                item(
                    "Wash & Fold",
                    60,
                    axis=("Weight", ["3 kg", "5 kg"], 40),
                    unit="kg",
                    mods=[
                        addon(
                            "Add-ons",
                            [("Stain treatment", 40), ("Fabric softener", 20), ("Pickup & drop", 30)],
                            max_select=2,
                        )
                    ],
                ),
            ],
            "Dry Clean": [
                ("Shirt Dry Clean", 80),
                ("Saree Dry Clean", 180),
                item("Curtain Dry Clean", 220, axis=("Size", ["Small", "Large"], 120)),
            ],
            "Express": [
                ("Express Service", 100),
                item("Monthly Laundry Plan", 900, recurring="monthly"),
            ],
        },
        "customers": [
            "Suman Rao",
            "Naveen Kumar",
            "Latha Menon",
            "Prakash Shetty",
            "Divya Nambiar",
        ],
        "expenses": ["Detergent", "Machine service", "Pickup fuel"],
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
        "plan": ("base_yr_v1", "yearly", "active"),
        "tagline": "Haircut, beard, bridal grooming",
        "catalog": {
            "Hair": [
                item(
                    "Haircut",
                    350,
                    axis=("Style", ["Classic", "Fade", "Layered"], 100),
                    mins=45,
                    mods=[addon("Hair add-ons", [("Head massage", 100), ("Hair wash", 80)], max_select=2)],
                ),
                ("Beard Trim", 150),
                item(
                    "Hair Colour",
                    900,
                    mins=60,
                    mods=[
                        addon(
                            "Colour add-ons",
                            [("Ammonia-free colour", 150), ("Deep conditioning", 200)],
                            max_select=1,
                        )
                    ],
                ),
                item("Monthly Grooming Membership", 1200, recurring="monthly"),
            ],
            "Skin": [
                item("Clean-up", 600, mins=30),
                ("Face Massage", 400, None, 20),
            ],
            "Bridal": [
                ("Bridal Package", 6500, None, 180),
            ],
        },
        "customers": [
            "Karan Shetty",
            "Divya Iyer",
            "Rahul Nayak",
            "Ananya Hegde",
            "Vivek Gowda",
            "Sneha Kamath",
            "Arjun Menon",
        ],
        "expenses": ["Salon rent", "Products", "Electricity bill"],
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
        "plan": ("trial_90_plus_90", "free", "trialing"),
        "tagline": "Nail art and bridal mehendi at your doorstep",
        "catalog": {
            "Nails": [
                item(
                    "Gel Polish",
                    500,
                    axis=("Shade", ["Nude", "Red", "Chrome"], 150),
                    mins=45,
                    mods=[
                        addon(
                            "Nail add-ons",
                            [("Nail art per nail", 50), ("Cuticle care", 100), ("Rhinestones", 150)],
                            max_select=3,
                        )
                    ],
                ),
                item("Nail Extensions", 800, axis=("Style", ["Plain", "Art"], 400), mins=90),
                ("Nail Art Kit", 450),
            ],
            "Mehendi": [
                item("Bridal Mehendi", 2500, axis=("Coverage", ["Hands", "Hands + Feet"], 2000), mins=180),
                ("Party Mehendi", 300, None, 30),
            ],
        },
        "customers": ["Khushi Patel", "Nidhi Mehta", "Tanvi Desai", "Ritika Shah", "Parth Modi"],
        "expenses": ["Nail supplies", "Travel fuel", "Mehendi cones"],
    },
    # ---- health and wellness ---------------------------------------------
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
        "plan": ("trial_90_plus_90", "free", "trialing"),
        "tagline": "General physician - evening consultations",
        "catalog": {
            "Consultations": [
                item(
                    "General Consultation",
                    300,
                    mins=20,
                    mods=[
                        addon(
                            "Consultation add-ons",
                            [("Medical certificate", 50), ("Diet chart", 100)],
                            max_select=2,
                        )
                    ],
                ),
                ("Follow-up Visit", 150, None, 10),
                ("Home Visit", 800, None, 60),
                item("Monthly Health Plan", 1500, recurring="monthly"),
            ],
            "Services": [
                ("Dressing", 100),
                ("Injection", 50),
            ],
            "Diagnostics": [
                ("BP Check", 30),
                ("Sugar Test", 60),
            ],
        },
        "customers": ["Prakash Deshpande", "Shalini Wagh", "Anil Bhosale", "Rupali Zade"],
        "expenses": ["Medical supplies", "Clinic rent"],
    },
    {
        "slug": "demo-pharmacy",
        "email": "pharmacy@demo.mystore.dev",
        "owner": "Vinod Patel",
        "name": "Shree Medicals",
        "whatsapp": "+919812300003",
        "area": "Navrangpura",
        "city": "Ahmedabad",
        "state": "Gujarat",
        "pincode": "380009",
        "gst": True,
        "age_days": 900,
        "plan": ("base_yr_v1", "yearly", "active"),
        "tagline": "Prescriptions, OTC medicines and wellness",
        "catalog": {
            "Medicines": [
                item(
                    "Paracetamol 500 mg",
                    30,
                    axis=("Pack", ["Strip of 10", "Box of 10"], 250),
                    mods=[DELIVERY],
                ),
                ("ORS Sachet", 20),
                item("Cough Syrup", 95, axis=("Size", ["60 ml", "100 ml"], 40)),
                ("Cetirizine 10 mg", 25),
            ],
            "Wellness": [
                ("Digital Thermometer", 180),
                ("Vitamin C Tablets", 150),
                ("First Aid Kit", 250),
                item("Monthly Medicine Refill", 600, recurring="monthly"),
            ],
            "Baby care": [
                ("Baby Diapers M", 399),
                ("Baby Wipes", 99),
            ],
        },
        "customers": ["Mehul Shah", "Rina Desai", "Jignesh Mehta", "Hetal Trivedi", "Kunal Joshi"],
        "expenses": ["Distributor invoice", "Shop rent", "Cold storage"],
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
        "plan": ("micro_free", "free", "downgraded"),
        "tagline": "Reiki, chakra balancing and crystal remedies",
        "catalog": {
            "Sessions": [
                item(
                    "Reiki Session",
                    1200,
                    mins=60,
                    mods=[
                        addon(
                            "Session add-ons",
                            [("Guided journal", 150), ("Follow-up call", 300)],
                            max_select=2,
                        )
                    ],
                ),
                ("Chakra Balancing", 900, None, 45),
                ("Distance Healing", 700, None, 30),
                item("Monthly Healing Circle", 1000, recurring="monthly"),
            ],
            "Remedies": [
                item("Crystal Set", 600, axis=("Set", ["Calm", "Focus", "Sleep"], 250)),
                ("Bach Flower Remedy", 250),
                ("Sage Smudge Stick", 180),
            ],
        },
        "customers": [
            "Ishita Sen",
            "Mohit Arora",
            "Leela Nair",
            "Vandana Kapoor",
            "Rohini Malhotra",
            "Aditya Bhatt",
        ],
        "expenses": ["Crystals and supplies", "Studio rent"],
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
        # Seeded closed at the end of seed_business: demos the closed-shop
        # storefront notice (browsable, ordering paused) on this login.
        "closed": True,
        "plan": ("base_yr_v1", "yearly", "active"),
        "tagline": "Kundli, matchmaking and gemstone guidance",
        "catalog": {
            "Consultations": [
                ("Kundli Reading", 1100, None, 45),
                ("Matchmaking", 800, None, 30),
                ("Gemstone Consultation", 500, None, 20),
                ("Vastu Visit", 1500, None, 60),
            ],
            "Remedies": [
                ("Rudraksha Mala", 350),
                item("Gemstone Ring", 2100, axis=("Stone", ["Amethyst", "Ruby", "Emerald"], 900)),
                ("Havan Kit", 450),
                ("Shri Yantra", 250),
            ],
            "Pooja": [
                item(
                    "Satyanarayan Pooja",
                    2500,
                    mins=120,
                    mods=[
                        addon(
                            "Pooja add-ons",
                            [("Prasad box", 100), ("Rudraksha bracelet", 200)],
                            max_select=2,
                        )
                    ],
                ),
                ("Griha Pravesh Pooja", 3500, None, 90),
            ],
        },
        "customers": ["Meena Bhatt", "Rajesh Vyas", "Pooja Trivedi", "Suresh Sharma", "Kavita Rathore"],
        "expenses": ["Puja samagri", "Office rent", "Electricity bill"],
    },
    # ---- creative and education ------------------------------------------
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
        "plan": ("base_qtr_v1", "quarterly", "active"),
        "tagline": "Paid promotions for Instagram and YouTube creators",
        "catalog": {
            "Promotions": [
                ("Instagram Story Promo", 1500, None, 20),
                item(
                    "Reel Promotion",
                    3000,
                    axis=("Reach Pack", ["10k", "50k", "100k"], 2500),
                    mins=30,
                    mods=[
                        addon(
                            "Promo add-ons",
                            [("Extra swipe-up link", 100), ("Creative edit", 500), ("24 h extension", 300)],
                            max_select=2,
                        )
                    ],
                ),
                ("YouTube Shoutout", 5000, None, 60),
            ],
            "Packages": [
                item(
                    "Monthly Growth Pack",
                    9000,
                    axis=("Months", ["1", "3", "6"], 8000),
                    recurring="monthly",
                ),
                ("Content Audit", 1200),
            ],
        },
        "customers": ["Riya Kapoor", "Aniket Rao", "Sneha Pillai", "Rahul Bose", "Mira Shah"],
        "expenses": ["Ad tools", "Internet bill", "Laptop EMI"],
    },
    {
        "slug": "demo-tuition",
        "email": "tuition@demo.mystore.dev",
        "owner": "Alka Joshi",
        "name": "Bright Minds Coaching",
        "whatsapp": "+919812300007",
        "area": "Aundh",
        "city": "Pune",
        "state": "Maharashtra",
        "pincode": "411007",
        "gst": False,
        "age_days": 500,
        "plan": ("base_yr_v1", "yearly", "active"),
        "tagline": "Maths, science and spoken English batches",
        "catalog": {
            "Classes": [
                item(
                    "Maths - Class 10",
                    1500,
                    axis=("Batch", ["Morning", "Evening"], 0),
                    mins=60,
                    recurring="monthly",
                    mods=[
                        addon(
                            "Class add-ons",
                            [("Workbook", 200), ("Doubt session", 150)],
                            max_select=2,
                        )
                    ],
                ),
                item("Science - Class 10", 1500, mins=60, recurring="monthly"),
                item("Spoken English", 1200, axis=("Batch", ["Morning", "Evening"], 0), mins=45),
                ("Olympiad Prep", 2000, None, 90),
            ],
            "Test Series": [
                ("Monthly Test", 300),
            ],
        },
        "customers": ["Rutuja Kale", "Anas Sheikh", "Pratik Jha", "Sakshi Deshpande", "Omkar Jadhav"],
        "expenses": ["Study material", "Class rent", "Internet bill"],
    },
    # ---- fashion and apparel ---------------------------------------------
    {
        "slug": "demo-garments",
        "email": "garments@demo.mystore.dev",
        "owner": "Farida Khan",
        "name": "Trend Threads",
        "whatsapp": "+919812300004",
        "area": "Banjara Hills",
        "city": "Hyderabad",
        "state": "Telangana",
        "pincode": "500034",
        "gst": True,
        "age_days": 650,
        "plan": ("base_yr_v1", "yearly", "active"),
        "tagline": "Kurtas, tees and dupattas in every size",
        "catalog": {
            "Kurtas": [
                item(
                    "Cotton Kurta",
                    899,
                    axes=[("Size", ["S", "M", "L", "XL"], 0), ("Colour", ["White", "Blue", "Maroon"], 0)],
                    stock=True,
                    unit="piece",
                    mrp=1099,
                    mods=[
                        addon(
                            "Alteration",
                            [("Hemming", 50), ("Take-in", 100)],
                            max_select=1,
                        )
                    ],
                ),
                item("Silk Kurta", 1499, axis=("Size", ["M", "L", "XL"], 100), stock=True),
            ],
            "T-Shirts": [
                item(
                    "Graphic Tee",
                    499,
                    axes=[("Size", ["S", "M", "L"], 0), ("Colour", ["Black", "White"], 0)],
                    stock=True,
                    mods=[GIFT_WRAP],
                ),
            ],
            "Accessories": [
                ("Cotton Dupatta", 299),
                ("Belt", 199),
            ],
        },
        "customers": [
            "Ayesha Begum",
            "Kiran Reddy",
            "Sanjay Verma",
            "Priya Rao",
            "Meghana Chowdhary",
            "Farhan Ali",
        ],
        "expenses": ["Wholesale purchase", "Shop rent", "Tailoring"],
    },
]

NAME_POOL = [
    "Aditi Rao", "Karan Malhotra", "Sneha Kulkarni", "Arjun Nair", "Priya Menon",
    "Vivek Bhat", "Kavya Reddy", "Nikhil Jain", "Pooja Desai", "Siddharth Bose",
    "Ananya Pillai", "Harsh Vardhan", "Meera Iyengar", "Rohan Kapoor", "Tanvi Shah",
    "Yash Gupta", "Shreya Joshi", "Devendra Singh", "Nandini Hegde", "Farhan Qureshi",
]

TIME_COLUMNS: dict[str, list[str]] = {
    "orders": ["created_at", "updated_at", "accepted_at", "completed_at", "canceled_at", "invoiced_at"],
    "order_items": ["created_at", "updated_at"],
    "slot_bookings": ["created_at", "updated_at", "starts_at", "ends_at"],
    "order_payments": ["created_at", "updated_at", "occurred_at", "verified_at"],
    "customer_ledger_entries": ["created_at", "occurred_at"],
    "customers": ["created_at", "updated_at"],
    "catalog_items": ["created_at", "updated_at"],
    "money_entries": ["created_at", "updated_at", "occurred_at"],
    "tasks": ["created_at", "updated_at", "completed_at", "remind_at"],
}


def auth_header(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


def _slug(text: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-") or "item"


def item_spec(entry) -> dict:
    """Normalise a tuple or dict catalog entry into one shape."""
    if isinstance(entry, dict):
        axes = entry.get("axes")
        if axes is None:
            axes = [entry["axis"]] if entry.get("axis") else []
        return {
            "name": entry["name"],
            "price": entry["price"],
            "mrp": entry.get("mrp"),
            "description": entry.get("description"),
            "axes": axes,
            "minutes": entry.get("minutes"),
            "unit_label": entry.get("unit_label"),
            "modifiers": entry.get("modifiers") or [],
            "track_inventory": entry.get("track_inventory"),
            "recurring": entry.get("recurring"),
            "window": bool(entry.get("window")),
            "daily_capacity": entry.get("daily_capacity"),
        }
    name, price = entry[0], entry[1]
    axis = entry[2] if len(entry) > 2 else None
    minutes = entry[3] if len(entry) > 3 else None
    return {
        "name": name,
        "price": price,
        "mrp": None,
        "description": None,
        "axes": [axis] if axis else [],
        "minutes": minutes,
        "unit_label": None,
        "modifiers": [],
        "track_inventory": None,
        "recurring": entry[4] if len(entry) > 4 else None,
        "window": False,
        "daily_capacity": None,
    }


def modifier_key(mod: dict) -> tuple:
    return (
        mod["name"],
        mod.get("selection_type", "multiple"),
        tuple(tuple(option) for option in mod["options"]),
    )


def history_days(age: int) -> int:
    """Weighted toward recent months: a shop grows, so old months are thinner."""
    return min(max(int(rng.triangular(2, age, max(3, age // 4))), 2), age)


def order_day_offsets(count: int, age: int) -> list[int]:
    """Days-ago per order, bucketed so every Orders date preset demos.

    Pure triangular backdating never lands on today/yesterday and almost
    never in the last 7 days, which made the Today/Yesterday/Last-7-days
    filters look broken on a fresh seed. Quotas first, history after.
    """
    offsets: list[int] = [0] * 3 + [1] * 2 + [rng.randint(2, 6) for _ in range(4)]
    offsets += [rng.randint(7, 29) for _ in range(max(2, count // 4))]
    while len(offsets) < count:
        offsets.append(max(30, history_days(age)) if age >= 30 else rng.randint(2, max(2, age)))
    rng.shuffle(offsets)
    return [min(day, age) for day in offsets[:count]]


def line_qty(item: dict) -> int:
    """One session per slot; weighed goods come in small decimals-friendly packs."""
    if item.get("timing_mode") == "exact_slot":
        return 1
    if item.get("unit_label") in {"kg", "g", "L", "ml"}:
        return rng.choice([1, 1, 2])
    return rng.randint(1, 4)


def line_extras(item: dict) -> dict:
    """A real variant and add-on selection for one order line."""
    extras: dict = {}
    variants = [row for row in item.get("variants") or [] if row.get("is_active", True)]
    if variants:
        extras["variant_id"] = rng.choice(variants)["id"]
    selected: list[dict] = []
    for group in item.get("modifier_groups") or []:
        options = group.get("options") or []
        if not options:
            continue
        if not group.get("is_required") and rng.random() < 0.5:
            continue
        max_select = int(group.get("max_select") or 1)
        count = 1
        if group.get("selection_type") != "single" and max_select > 1:
            count = rng.randint(1, min(2, max_select, len(options)))
        for option in rng.sample(options, k=min(count, len(options))):
            selected.append(
                {
                    "option_id": option["id"],
                    "group_name": group["name"],
                    "option_label": option["label"],
                    "price_delta_paise": int(option.get("price_delta_paise") or 0),
                }
            )
    if selected:
        extras["selected_modifiers"] = selected
    return extras


def write_media(key: str, label: str, hue: int, *, wide: bool = False) -> str:
    """Write a lightweight SVG placeholder into the local media store."""
    target = get_settings().local_media_path / key
    target.parent.mkdir(parents=True, exist_ok=True)
    width, height = (1600, 500) if wide else (800, 800)
    safe = html.escape(label)
    svg = f"""<svg xmlns="http://www.w3.org/2000/svg" width="{width}" height="{height}" viewBox="0 0 {width} {height}">
  <defs>
    <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="hsl({hue} 45% 90%)"/>
      <stop offset="1" stop-color="hsl({(hue + 45) % 360} 55% 70%)"/>
    </linearGradient>
  </defs>
  <rect width="{width}" height="{height}" fill="url(#g)"/>
  <circle cx="{width - 140}" cy="130" r="170" fill="hsl({(hue + 90) % 360} 65% 88%)" opacity="0.75"/>
  <circle cx="90" cy="{height - 80}" r="120" fill="hsl({(hue + 180) % 360} 55% 82%)" opacity="0.6"/>
  <text x="56" y="{height - 60}" font-family="Inter, sans-serif" \
font-size="{44 if wide else 52}" font-weight="700" fill="#1c1917">{safe}</text>
</svg>
"""
    target.write_text(svg, encoding="utf-8")
    return key


def check(response: httpx.Response, what: str) -> dict:
    if response.status_code >= 400:
        hint = ""
        if response.status_code == 429:
            hint = (
                " Hint: auth registration is limited to 10/hour per IP on an external"
                " API server; restart it or set AUTH_RATE_LIMIT_ENABLED=false when seeding."
            )
        raise RuntimeError(f"{what} failed [{response.status_code}]: {response.text[:400]}.{hint}")
    return response.json() if response.content else {}


async def sign_in(client: httpx.AsyncClient, email: str, owner: str) -> str:
    # Register first: on a fresh database every login would 401 (no user yet),
    # which spammed the seed log. Existing accounts conflict on register and
    # fall through to login.
    registered = await client.post(
        f"{API}/auth/register",
        json={"email": email, "password": PASSWORD, "full_name": owner},
    )
    if registered.status_code < 400:
        return registered.json()["access_token"]
    login = await client.post(f"{API}/auth/login", json={"email": email, "password": PASSWORD})
    try:
        return check(login, f"login {email}")["access_token"]
    except RuntimeError as exc:
        # A non-duplicate register failure (e.g. 400 PASSWORD_BREACHED) is the
        # real cause; the login 401 that follows it only says "no such user".
        raise RuntimeError(
            f"{exc} (register also failed [{registered.status_code}]: "
            f"{registered.text[:200]})"
        ) from exc


async def shift(conn: psycopg.Connection, table: str, key: str, value: str, days: int) -> None:
    columns = TIME_COLUMNS[table]
    sets = ", ".join(f"{column} = {column} - make_interval(days => %s)" for column in columns)
    await conn.execute(
        f"UPDATE {table} SET {sets} WHERE {key} = %s",  # noqa: S608 - fixed identifiers
        [days] * len(columns) + [value],
    )


async def open_business(
    client: httpx.AsyncClient, business: dict
) -> tuple[dict[str, str], str] | None:
    """Phase 1: create the account and merchant, no data yet.

    Returns ``(headers, merchant_id)`` for a new shop, or None when it exists.
    """
    token = await sign_in(client, business["email"], business["owner"])
    headers = auth_header(token)

    shop = await client.get(f"{API}/auth/me", headers=headers)
    memberships = check(shop, "me").get("memberships") or []
    existing = next((row for row in memberships if row.get("slug") == business["slug"]), None)
    if existing:
        return None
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
    return headers, merchant_id


async def seed_upcoming_bookings(
    client: httpx.AsyncClient,
    headers: dict[str, str],
    merchant_id: str,
    items: list[dict],
) -> int:
    """Leave a few future appointments so today's timeline is not empty."""
    slot_items = [row for row in items if row.get("timing_mode") == "exact_slot"]
    tomorrow = (date.today() + timedelta(days=1)).isoformat()
    made = 0
    for item in slot_items[:2]:
        variants = [
            row for row in item.get("variants") or [] if row.get("is_active", True)
        ]
        variant_id = variants[0]["id"] if variants else None
        slots = await attempt(
            "upcoming slots",
            lambda i=item, v=variant_id: send(
                client.get(
                    f"{API}/m/{merchant_id}/catalog/items/{i['id']}/slots",
                    headers=headers,
                    params={
                        "days": 3,
                        "start_date": tomorrow,
                        **({"variant_id": v} if v else {}),
                    },
                ),
                "slots",
            ),
        )
        entries = (slots or {}).get("slots") or []
        if not entries:
            continue
        entry = entries[0]
        order = await attempt(
            "upcoming booking",
            lambda i=item, s=entry, v=variant_id: send(
                client.post(
                    f"{API}/m/{merchant_id}/orders",
                    headers=headers,
                    json={
                        "buyer_name": "Upcoming Customer",
                        "lines": [
                            {
                                "catalog_item_id": i["id"],
                                "variant_id": v,
                                "qty": 1,
                                "item_type": i.get("fulfillment_type", "physical"),
                                "line_discount_paise": 0,
                                "timing_mode": "exact_slot",
                                "starts_at": s["starts_at"],
                                "ends_at": s["ends_at"],
                            }
                        ],
                        "accepted": True,
                    },
                ),
                "upcoming booking",
            ),
        )
        if order:
            made += 1
    return made


async def seed_business(
    client: httpx.AsyncClient,
    db: psycopg.AsyncConnection,
    business: dict,
    headers: dict[str, str],
    merchant_id: str,
) -> str:
    # Base-plan shops switch plan up front so GST invoices and cost prices are
    # exercised while seeding; other plans switch after the data is built so
    # free-basic limits never block the demo history.
    if business["plan"][0].startswith("base_"):
        await db.execute(
            "UPDATE merchant_subscriptions SET plan_code = %s, billing_interval = %s, "
            "extra_staff_seats = %s, "
            "status = 'active', current_period_start = now() - interval '10 days', "
            "current_period_end = now() + interval '20 days' WHERE merchant_id = %s",
            (
                business["plan"][0],
                business["plan"][1],
                # Every plan now includes only the owner seat; the superstore
                # demo's staff helper needs one purchased extra seat.
                1 if business["slug"] == "demo-superstore" else 0,
                merchant_id,
            ),
        )

    # ---- brand images (local media store) --------------------------------
    brand_hue = rng.randint(0, 359)
    logo_key = write_media(
        f"merchant/{merchant_id}/brand/logo.svg", business["name"], brand_hue
    )
    banner_key = write_media(
        f"merchant/{merchant_id}/brand/banner.svg", business["tagline"], brand_hue, wide=True
    )

    # ---- profile / storefront -------------------------------------------
    link_host = business["slug"].removeprefix("demo-")
    takes_bookings = any(
        item_spec(entry)["minutes"]
        for entries in business["catalog"].values()
        for entry in entries
    )
    check(
        await client.patch(
            f"{API}/m/{merchant_id}/settings",
            headers=headers,
            json={
                "merchant": {
                    "display_name": business["name"],
                    "feature_flags": {
                        "slots": takes_bookings,
                        "plans": True,
                        "customer_gst": True,
                    },
                },
                "storefront": {
                    "is_live": True,
                    "tagline": business["tagline"],
                    "logo_key": logo_key,
                    "banner_key": banner_key,
                    "storefront_layout": rng.choice(["list", "grid"]),
                    "storefront_accent": rng.choice(
                        ["teal", "terracotta", "forest", "indigo", "maroon"]
                    ),
                    "shop_notice": rng.choice(
                        [
                            "Free delivery within 3 km",
                            "Order cakes 24 hrs in advance",
                            "Open 9 am - 9 pm, all days",
                            "Same-day pickup before 6 pm",
                        ]
                    ),
                    "location_label": f"{business['area']}, {business['city']}",
                    "full_address": (
                        f"{business['name']}, {business['area']}, "
                        f"{business['city']}, {business['state']} {business['pincode']}"
                    ),
                    "description": (
                        f"{business['name']} in {business['area']}, {business['city']} - "
                        f"{business['tagline'].lower()}. Order online, pay by UPI or credit."
                    ),
                    "address_display": rng.choice(["full", "locality", "full"]),
                    "show_hours": True,
                    "links": [
                        {"label": "Instagram", "url": f"https://instagram.com/{link_host}"},
                        {"label": "Google Maps", "url": "https://maps.google.com/?q=shop"},
                    ],
                    "order_notes": ["Orders accepted on WhatsApp", "Cash and UPI accepted"],
                    # Wide hours keep every seeded slot inside the working day.
                    "weekly_hours": {
                        day: {"open": "09:00", "close": "20:00"}
                        for day in ("mon", "tue", "wed", "thu", "fri", "sat", "sun")
                    },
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
    modifier_groups: dict[tuple, dict] = {}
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
            spec = item_spec(entry)
            name, price = spec["name"], spec["price"]
            minutes = spec["minutes"]
            media_key = write_media(
                f"merchant/{merchant_id}/items/{_slug(name)}.svg",
                name,
                rng.randint(0, 359),
            )
            track_inventory = (
                spec["track_inventory"]
                if spec["track_inventory"] is not None
                else rng.random() < 0.4 and not minutes
            )
            axes = spec["axes"]
            variant_options = [
                {"name": axis_name, "values": choices} for axis_name, choices, _ in axes
            ]
            combinations = (
                list(itertools.product(*[choices for _, choices, _ in axes])) if axes else []
            )
            variants = [
                {
                    "option1": combo[0],
                    "option2": combo[1] if len(combo) > 1 else None,
                    "option3": combo[2] if len(combo) > 2 else None,
                    "price_paise": (
                        price
                        + sum(
                            choices.index(value) * step
                            for (_, choices, step), value in zip(axes, combo, strict=True)
                        )
                    )
                    * 100,
                    "stock_qty": rng.randint(3, 40) if track_inventory else None,
                    "is_active": True,
                    "sort_order": index,
                }
                for index, combo in enumerate(combinations)
            ]
            modifier_ids: list[str] = []
            for mod in spec["modifiers"]:
                key = modifier_key(mod)
                group = modifier_groups.get(key)
                if group is None:
                    options = mod["options"]
                    selection = mod.get("selection_type", "multiple")
                    required = bool(mod.get("is_required"))
                    group = check(
                        await client.post(
                            f"{API}/m/{merchant_id}/catalog/modifier-groups",
                            headers=headers,
                            json={
                                "name": mod["name"],
                                "selection_type": selection,
                                "is_required": required,
                                "min_select": mod.get("min_select", 1 if required else 0),
                                "max_select": mod.get(
                                    "max_select", 1 if selection == "single" else len(options)
                                ),
                                "options": [
                                    {
                                        "label": label,
                                        "price_delta_paise": int(delta) * 100,
                                        "sort_order": option_index,
                                    }
                                    for option_index, (label, delta) in enumerate(options)
                                ],
                            },
                        ),
                        f"modifier group {mod['name']}",
                    )
                    modifier_groups[key] = group
                modifier_ids.append(group["id"])
            item = check(
                await client.post(
                    f"{API}/m/{merchant_id}/catalog/items",
                    headers=headers,
                    json={
                        "name": name,
                        "description": spec["description"] or CATEGORY_NOTES.get(category),
                        "category_id": category_row["id"],
                        "visibility": "public",
                        "fulfillment_type": "service" if minutes else "physical",
                        "pricing_mode": "fixed",
                        "billing_cadence": "recurring" if spec["recurring"] else "one_time",
                        "recurring_interval": spec["recurring"],
                        "timing_mode": (
                            "exact_slot" if minutes else "date_window" if spec["window"] else "none"
                        ),
                        "duration_mins": minutes,
                        "daily_capacity_limit": spec["daily_capacity"],
                        # Long horizon: seeded order history spreads across months.
                        "max_advance_days": 365,
                        # One-on-one slots hide the quantity stepper.
                        "max_qty_per_order": 1 if minutes else None,
                        "min_order_qty": 1,
                        "qty_step": 1,
                        "base_price_paise": price * 100,
                        "compare_at_price_paise": (
                            spec["mrp"] * 100 if spec["mrp"] else None
                        ),
                        "unit_label": spec["unit_label"],
                        "track_inventory": track_inventory,
                        "stock_qty": (
                            rng.randint(10, 120) if track_inventory and not variants else None
                        ),
                        "is_out_of_stock": False,
                        "buffer_mins": 0,
                        "max_bookings_per_slot": 1,
                        "is_tax_inclusive": True,
                        "tax_rate_bps": 500 if business["gst"] else None,
                        "hsn_sac_code": "9997" if business["gst"] else None,
                        "variant_options": variant_options,
                        "variants": variants,
                        "modifier_group_ids": modifier_ids,
                        "media": [{"media_key": media_key, "sort_order": 0}],
                    },
                ),
                f"item {name}",
            )
            created_items.append(item)

    # ---- pricing modes & storefront variations ---------------------------
    hero = created_items[0]
    hero_price = int(hero.get("base_price_paise") or 50000)
    custom_item = check(
        await client.post(
            f"{API}/m/{merchant_id}/catalog/items",
            headers=headers,
            json={
                "name": f"Custom {hero['name']}",
                "description": "Tell us what you need and we'll quote before starting.",
                "category_id": hero.get("category_id"),
                "visibility": "public",
                "fulfillment_type": "service",
                "pricing_mode": "ask_price",
                "base_price_paise": None,
                "billing_cadence": "one_time",
                "min_order_qty": 1,
                "qty_step": 1,
                "is_tax_inclusive": True,
                "media": [
                    {
                        "media_key": write_media(
                            f"merchant/{merchant_id}/items/custom-order.svg",
                            f"Custom {hero['name']}",
                            rng.randint(0, 359),
                        ),
                        "sort_order": 0,
                    }
                ],
            },
        ),
        "ask-price item",
    )
    created_items.append(custom_item)

    premium_item = check(
        await client.post(
            f"{API}/m/{merchant_id}/catalog/items",
            headers=headers,
            json={
                "name": f"Premium {hero['name']}",
                "description": f"Premium option of {hero['name']}, with extra care and finish.",
                "category_id": hero.get("category_id"),
                "visibility": "public",
                "fulfillment_type": hero.get("fulfillment_type", "physical"),
                "pricing_mode": "starts_from",
                "base_price_paise": int(hero_price * 1.6),
                "billing_cadence": "one_time",
                "min_order_qty": 1,
                "qty_step": 1,
                "is_tax_inclusive": True,
                "media": [
                    {
                        "media_key": write_media(
                            f"merchant/{merchant_id}/items/premium.svg",
                            f"Premium {hero['name']}",
                            rng.randint(0, 359),
                        ),
                        "sort_order": 0,
                    }
                ],
            },
        ),
        "starting-from item",
    )
    created_items.append(premium_item)

    # Stars, stock and visibility variations on the same shop page.
    for item in created_items[:3]:
        await attempt(
            "pin featured",
            lambda row=item: send(
                client.patch(
                    f"{API}/m/{merchant_id}/catalog/items/{row['id']}",
                    headers=headers,
                    json={"is_featured": True},
                ),
                "featured",
            ),
        )
    variations = created_items[3:]
    if variations:
        await attempt(
            "out of stock",
            lambda row=variations[0]: send(
                client.patch(
                    f"{API}/m/{merchant_id}/catalog/items/{row['id']}",
                    headers=headers,
                    json={"is_out_of_stock": True},
                ),
                "out of stock",
            ),
        )
    if len(variations) > 1:
        await attempt(
            "internal item",
            lambda row=variations[1]: send(
                client.patch(
                    f"{API}/m/{merchant_id}/catalog/items/{row['id']}",
                    headers=headers,
                    json={"visibility": "internal"},
                ),
                "internal",
            ),
        )
    if len(variations) > 2:
        await attempt(
            "archived item",
            lambda row=variations[2]: send(
                client.delete(
                    f"{API}/m/{merchant_id}/catalog/items/{row['id']}", headers=headers
                ),
                "archive",
            ),
        )
    if len(variations) > 3:
        removed = await attempt(
            "deleted item",
            lambda row=variations[3]: send(
                client.delete(
                    f"{API}/m/{merchant_id}/catalog/items/{row['id']}/permanent",
                    headers=headers,
                ),
                "delete",
            ),
        )
        if removed is not None:
            # Soft-deleted items are invisible to the order API from now on.
            created_items = [
                row for row in created_items if row["id"] != variations[3]["id"]
            ]

    # ---- customers -------------------------------------------------------
    customers: list[dict] = []
    names = list(business["customers"]) + rng.sample(NAME_POOL, k=rng.randint(8, 14))
    for index, name in enumerate(dict.fromkeys(names)):
        phone = (
            None
            if index % 9 == 8
            else f"+9198{rng.randint(10_000_000, 99_999_999)}"
        )
        row = check(
            await client.post(
                f"{API}/m/{merchant_id}/customers",
                headers=headers,
                json={
                    "name": name,
                    "phone": phone,
                    "email": f"{_slug(name)}.{index}@example.com" if index % 4 == 0 else None,
                    "company_name": f"{name.split()[0]} Traders" if index % 7 == 3 else None,
                    "city": business["city"],
                    "state": business["state"],
                    "country": "India",
                    "pincode": business["pincode"],
                    "address_line1": f"{rng.randint(1, 90)}, {business['area']}",
                    "locality": business["area"],
                    "notes": rng.choice(
                        [
                            None,
                            None,
                            "Prefers evening delivery",
                            "Regular monthly buyer",
                            "Pays by UPI",
                            "Call before visiting",
                        ]
                    ),
                    "lifecycle_status": rng.choice(
                        ["active", "active", "active", "lead"]
                    ),
                    "tags": rng.sample(
                        ["regular", "wholesale", "vip", "credit", "delivery"],
                        k=rng.randint(0, 2),
                    ),
                },
            ),
            f"customer {name}",
        )
        customers.append(row)

    # ---- orders + payments ----------------------------------------------
    orderable = [
        item
        for item in created_items
        if item.get("timing_mode") in (None, "none", "exact_slot", "date_window")
        and item.get("pricing_mode") == "fixed"
    ]
    orderable = orderable or [
        item for item in created_items if item.get("pricing_mode") == "fixed"
    ] or created_items
    ask_items = [item for item in created_items if item.get("pricing_mode") == "ask_price"]
    start_items = [item for item in created_items if item.get("pricing_mode") == "starts_from"]

    plan_cycle = [
        "accepted_paid",
        "accepted_paid",
        "completed_paid",
        "accepted_partial",
        "accepted_partial",
        "accepted_unpaid",
        "accepted",
        "accepted_active",
        "completed",
        "requested",
        "requested_unfinalized",
        "accepted_finalized",
        "declined",
        "cancelled",
        "paid_active",
        "paid_extra",
        "khata_billed",
        "gst_invoiced",
    ]
    total_orders = min(60, max(18, business["age_days"] // 22))
    # Repeat buyers dominate a small shop; any legacy archived rows are skipped.
    active_customers = [
        row for row in customers if row.get("lifecycle_status") != "archived"
    ] or customers
    regulars = active_customers[: max(3, len(active_customers) // 3)] if active_customers else []
    order_ids: list[str] = []
    invoiced_count = 0
    # Amount-sort extremes demo deterministically: cheapest, then priciest.
    by_price = sorted(orderable, key=lambda row: row.get("base_price_paise") or 0)
    order_failures: list[str] = []
    for index in range(total_orders):
        try:
            plan = plan_cycle[index % len(plan_cycle)]
            wants_variable = plan in {"requested_unfinalized", "accepted_finalized"}
            if index == 0 and by_price:
                picked = [by_price[0]]
            elif index == 1 and by_price:
                picked = [by_price[-1]]
            else:
                picked = rng.sample(orderable, k=min(len(orderable), rng.randint(1, 3)))
            if wants_variable:
                if ask_items:
                    picked.append(ask_items[0])
                if start_items and plan == "accepted_finalized":
                    picked.append(start_items[0])
            picked = list({item["id"]: item for item in picked}.values())
            if active_customers and rng.random() < 0.85:
                pool = regulars if regulars and rng.random() < 0.65 else active_customers
                customer = rng.choice(pool)
            else:
                customer = None
            accepted_flag = plan not in {
                "requested",
                "requested_unfinalized",
                "accepted_finalized",
                "declined",
            }
            fulfillment_mode = rng.choice(
                ["at_my_place", "at_your_place", "at_your_place", "online_remote"]
            )
            fulfillment_date = (
                (date.today() + timedelta(days=index % 5 + 1)).isoformat()
                if fulfillment_mode in {"at_my_place", "at_your_place"}
                else None
            )
            extra_charges: list[dict] = []
            if fulfillment_mode == "at_your_place":
                extra_charges.append(
                    {
                        "label": "Delivery",
                        "charge_type": "delivery",
                        "amount_paise": rng.choice([2000, 4000, 6000]),
                        "is_taxable": bool(business["gst"]),
                        "tax_rate_bps": 1800 if business["gst"] else 0,
                        "is_tax_inclusive": True,
                        "hsn_sac_code": "9968" if business["gst"] else None,
                    }
                )
            order = check(
                await client.post(
                    f"{API}/m/{merchant_id}/orders",
                    headers=headers,
                    json={
                        "customer_id": customer["id"] if customer else None,
                        "buyer_name": customer["name"] if customer else None,
                        "buyer_phone": customer["phone"] if customer else None,
                        "buyer_state_code": "27" if business["gst"] else None,
                        "fulfillment_mode": fulfillment_mode,
                        "fulfillment_date": fulfillment_date,
                        "extra_charges": extra_charges,
                        "lines": [
                            {
                                **line_extras(item),
                                "catalog_item_id": item["id"],
                                "qty": line_qty(item),
                                "item_type": item.get("fulfillment_type", "physical"),
                                "line_discount_paise": rng.choice([0, 0, 0, 1000]),
                                "timing_mode": item.get("timing_mode") or "none",
                                "starts_at": (
                                    datetime.now(ZoneInfo("Asia/Kolkata"))
                                    + timedelta(days=index * 4 + position + 1)
                                )
                                .replace(
                                    hour=9 + (position % 8),
                                    minute=0,
                                    second=0,
                                    microsecond=0,
                                )
                                .isoformat()
                                if item.get("timing_mode") == "exact_slot"
                                else None,
                                "preferred_date": (
                                    (date.today() + timedelta(days=index % 20 + 1)).isoformat()
                                    if item.get("timing_mode") == "date_window"
                                    else None
                                ),
                                "preferred_window": (
                                    rng.choice(["morning", "afternoon", "evening", "anytime"])
                                    if item.get("timing_mode") == "date_window"
                                    else None
                                ),
                            }
                            for position, item in enumerate(picked)
                        ],
                        "discount_type": "flat" if rng.random() < 0.15 else "none",
                        "discount_value": rng.choice([1000, 2500])
                        if rng.random() < 0.15
                        else 0,
                        "customer_note": rng.choice(
                            [
                                None,
                                "Please deliver after 6 pm",
                                "Call before coming",
                                "Extra spicy please",
                                "Gift wrap if possible",
                            ]
                        ),
                        "accepted": accepted_flag,
                    },
                ),
                "order",
            )
            order_id = order["id"]
            order_ids.append(order_id)
            total_paise = int(order["grand_total_paise"])

            async def act(
                action: str,
                reason: str | None = None,
                finalized: list[dict] | None = None,
                _order_id: str = order_id,
            ) -> dict:
                body: dict = {"reason": reason}
                if finalized is not None:
                    body["finalized_item_prices"] = finalized
                return check(
                    await client.post(
                        f"{API}/m/{merchant_id}/orders/{_order_id}/actions/{action}",
                        headers=headers,
                        json=body,
                    ),
                    f"action {action}",
                )

            async def pay(amount: int, _order_id: str = order_id) -> None:
                check(
                    await client.post(
                        f"{API}/m/{merchant_id}/orders/{_order_id}/payments",
                        headers=headers,
                        json={
                            "amount_paise": max(1, amount),
                            "payment_mode": rng.choices(
                                ["upi", "cash", "card", "bank_transfer"],
                                weights=[55, 30, 10, 5],
                            )[0],
                            "direction": "inflow",
                            "verified": True,
                        },
                    ),
                    "payment",
                )

            if plan == "declined":
                await act("cancel", "Item not available")
            elif plan == "cancelled":
                await act("cancel")
            elif plan == "accepted_finalized":
                detail = check(
                    await client.get(
                        f"{API}/m/{merchant_id}/orders/{order_id}", headers=headers
                    ),
                    "detail",
                )
                finalized = []
                for line in detail.get("items", []):
                    if line.get("is_price_finalized") is False and line.get("id"):
                        if line.get("pricing_mode_snapshot") == "ask_price":
                            price = rng.choice([40000, 75000, 120000])
                        else:
                            price = int(line.get("unit_price_paise") or 50000) + rng.randint(
                                0, 20000
                            )
                        finalized.append(
                            {"order_item_id": line["id"], "unit_price_paise": price}
                        )
                result = await act("accept", None, finalized)
                total_paise = int(result.get("grand_total_paise") or total_paise)
            elif plan in {"accepted_active", "accepted_paid", "accepted_partial", "accepted_unpaid", "gst_invoiced"}:
                pass  # accepted orders need no further status steps

            if plan in {"accepted_paid", "completed_paid", "paid_active", "gst_invoiced"}:
                # Some customers settle in two instalments, not one.
                if total_paise > 5000 and rng.random() < 0.3:
                    first = total_paise // 2
                    await pay(first)
                    await pay(total_paise - first)
                else:
                    await pay(total_paise)
            elif plan == "accepted_partial":
                await pay(total_paise // 2)
            elif plan == "paid_extra":
                await pay(total_paise + 10000)
            elif plan == "khata_billed" and customer:
                # Confirming an order with a linked customer already posts the
                # Credit charge, so there is nothing left to bill manually.
                pass

            if plan in {"completed_paid", "completed", "gst_invoiced"}:
                await act("complete")

            if plan == "gst_invoiced":
                existing_detail = await attempt(
                    "invoice check",
                    lambda oid=order_id: send(
                        client.get(f"{API}/m/{merchant_id}/orders/{oid}", headers=headers),
                        "detail",
                    ),
                )
                if existing_detail and not existing_detail.get("invoice_number"):
                    issued = await attempt(
                        "finalize invoice",
                        lambda oid=order_id, gst=bool(business["gst"]): send(
                            client.post(
                                f"{API}/m/{merchant_id}/orders/{oid}/invoice",
                                headers=headers,
                                json={"is_gst_invoice": gst},
                            ),
                            "invoice",
                        ),
                    )
                    if issued and issued.get("invoice_number"):
                        invoiced_count += 1

        except Exception:
            order_failures.append(plan)
            print(f"seed order {index} ({plan}) failed for {business['slug']}", flush=True)
            traceback.print_exc()
            continue

    # Invoice-number search must always demo: if the best-effort attempts
    # above landed fewer than 3 invoices, finalize a few accepted orders.
    if invoiced_count < 3:
        for oid in order_ids:
            if invoiced_count >= 3:
                break
            detail = await attempt(
                "invoice top-up check",
                lambda oid=oid: send(
                    client.get(f"{API}/m/{merchant_id}/orders/{oid}", headers=headers),
                    "detail",
                ),
            )
            if not detail or detail.get("invoice_number"):
                if detail and detail.get("invoice_number"):
                    invoiced_count += 1
                continue
            if detail.get("order_status") == "accepted":
                completed = await attempt(
                    "complete for invoice",
                    lambda oid=oid: send(
                        client.post(
                            f"{API}/m/{merchant_id}/orders/{oid}/actions/complete",
                            headers=headers,
                            json={},
                        ),
                        "complete",
                    ),
                )
                if not completed:
                    continue
            elif detail.get("order_status") != "completed":
                continue
            issued = await attempt(
                "invoice top-up",
                lambda oid=oid: send(
                    client.post(
                        f"{API}/m/{merchant_id}/orders/{oid}/invoice",
                        headers=headers,
                        json={"is_gst_invoice": bool(business["gst"])},
                    ),
                    "invoice",
                ),
            )
            if issued and issued.get("invoice_number"):
                invoiced_count += 1

    # ---- khata ledger entries --------------------------------------------
    ledger_ids: list[str] = []
    for customer in customers:
        for _ in range(rng.randint(0, 5)):
            kind = rng.choice(["you_gave", "you_gave", "you_got"])
            entry = check(
                await client.post(
                    f"{API}/m/{merchant_id}/customers/{customer['id']}/ledger",
                    headers=headers,
                    json={
                        "kind": kind,
                        "amount_paise": rng.choice([10000, 25000, 50000, 120000, 350000]),
                        "payment_mode": rng.choice(["cash", "upi"]) if kind == "you_got" else None,
                        "note": rng.choice(
                            [None, "Monthly settlement", "Credit purchase", "Advance paid"]
                        )
                        if kind == "you_gave"
                        else None,
                    },
                ),
                "ledger entry",
            )
            ledger_ids.append(entry["id"])

    # ---- money diary -----------------------------------------------------
    money_ids: list[str] = []
    for _ in range(rng.randint(20, 55)):
        is_income = rng.random() < 0.18
        row = check(
            await client.post(
                f"{API}/m/{merchant_id}/money/entries",
                headers=headers,
                json={
                    "entry_type": "other_income" if is_income else "expense",
                    "amount_paise": rng.choice(
                        [20000, 45000, 80000, 150000, 320000, 750000]
                    ),
                    "payment_mode": rng.choice(["cash", "upi", "bank_transfer"]),
                    "party_name": (
                        rng.choice(["Walk-in sale", "Bulk order", "Repair job"])
                        if is_income
                        else rng.choice(business["expenses"])
                    ),
                    "note": rng.choice([None, "Paid in full", "Monthly", "Part payment"]),
                },
            ),
            "money entry",
        )
        money_ids.append(row["id"])

    # ---- tasks -----------------------------------------------------------
    task_titles = [
        ("Call wholesaler for new stock", 1, "high"),
        ("Collect pending payment", 3, "normal"),
        ("File GST summary", 10, "normal"),
        ("Fix the billing printer", 2, "high"),
        ("Pay staff salary", 6, "high"),
        ("Order packaging material", 8, "normal"),
        ("Follow up with VIP customer", 4, "normal"),
        ("Renew shop insurance", 21, "normal"),
        ("Clean the display shelves", -2, "normal"),
        ("Review monthly expenses", 12, "normal"),
    ]
    task_ids: list[str] = []
    for title, due_offset, priority in rng.sample(task_titles, k=rng.randint(7, len(task_titles))):
        row = check(
            await client.post(
                f"{API}/m/{merchant_id}/tasks",
                headers=headers,
                json={
                    "title": title,
                    "priority": priority,
                    "due_date": (date.today() + timedelta(days=due_offset)).isoformat(),
                    "repeat_cycle": rng.choice(["none", "none", "monthly", "weekly"]),
                },
            ),
            "task",
        )
        task_ids.append(row["id"])

    # ---- storefront + recurring orders (every shop) -----------------------
    # The Orders Source filter must demo on every shop, not only the
    # full-features one: one fresh storefront request, one older paid
    # storefront order, and one recurring-billed order. Best-effort.
    forced_order_days: dict[str, int] = {}
    public = await attempt(
        "public catalog (extras)",
        lambda: send(client.get(f"{API}/public/s/{business['slug']}"), "public catalog"),
    )
    def _publicly_orderable(row: dict) -> bool:
        return row.get("timing_mode") == "none" and row.get("availability_badge") != "out_of_stock"

    public_items = [row for row in (public or {}).get("items", []) if _publicly_orderable(row)]
    # Prefer a fixed-price item needing no variant choice and no required
    # add-ons (accepting it needs no price finalization); the fallback still
    # passes its first active variant and finalizes prices on accept below.
    sellable = next(
        (
            row
            for row in public_items
            if row.get("pricing_mode") == "fixed"
            and not row.get("variants")
            and not any(g.get("is_required") for g in row.get("modifier_groups") or [])
        ),
        next(
            (
                row
                for row in public_items
                if not row.get("variants")
                and not any(g.get("is_required") for g in row.get("modifier_groups") or [])
            ),
            public_items[0] if public_items else None,
        ),
    )

    def _public_line(row: dict) -> dict:
        line: dict = {"item_id": row["id"], "qty": 1}
        variants = [v for v in row.get("variants") or [] if v.get("is_active", True)]
        if variants:
            line["variant_id"] = variants[0]["id"]
        return line
    if sellable:
        storefront_specs = [
            ("Anita Storefront", "+919999000111", 0, False),
            ("Rahul Storefront", "+919999000333", min(rng.randint(3, 20), business["age_days"]), True),
        ]
        for buyer_name, buyer_phone, day_offset, settle in storefront_specs:
            sent = await attempt(
                f"storefront order ({buyer_name})",
                lambda name=buyer_name, phone=buyer_phone: send(
                    client.post(
                        f"{API}/public/s/{business['slug']}/orders",
                        json={
                            "buyer_name": name,
                            "buyer_phone": phone,
                            "lines": [_public_line(sellable)],
                        },
                    ),
                    "storefront order",
                ),
            )
            if not sent or not sent.get("order_number"):
                continue
            found = await attempt(
                "find storefront order",
                lambda number=str(sent["order_number"]): send(
                    client.get(
                        f"{API}/m/{merchant_id}/orders",
                        headers=headers,
                        params={"q": number},
                    ),
                    "find order",
                ),
            )
            rows = (found or {}).get("items") or []
            if not rows:
                continue
            extra_id = rows[0]["id"]
            order_ids.append(extra_id)
            forced_order_days[extra_id] = day_offset
            if settle:
                detail = await attempt(
                    "storefront order detail",
                    lambda oid=extra_id: send(
                        client.get(f"{API}/m/{merchant_id}/orders/{oid}", headers=headers),
                        "detail",
                    ),
                )
                finalized = [
                    {
                        "order_item_id": line["id"],
                        "unit_price_paise": int(line.get("unit_price_paise") or 0),
                    }
                    for line in (detail or {}).get("items", [])
                    if line.get("is_price_finalized") is False and line.get("id")
                ]
                accepted_row = await attempt(
                    "accept storefront order",
                    lambda oid=extra_id, finals=finalized: send(
                        client.post(
                            f"{API}/m/{merchant_id}/orders/{oid}/actions/accept",
                            headers=headers,
                            json={"reason": None, "finalized_item_prices": finals},
                        ),
                        "accept order",
                    ),
                )
                total = int((accepted_row or detail or {}).get("grand_total_paise") or 0)
                if total > 0:
                    await attempt(
                        "pay storefront order",
                        lambda oid=extra_id, amount=total: send(
                            client.post(
                                f"{API}/m/{merchant_id}/orders/{oid}/payments",
                                headers=headers,
                                json={
                                    "amount_paise": amount,
                                    "payment_mode": "upi",
                                    "direction": "inflow",
                                    "verified": True,
                                },
                            ),
                            "payment",
                        ),
                    )

    if customers:
        recurring_item = next(
            (row for row in created_items if row.get("billing_cadence") == "recurring"), None
        )
        plan = await attempt(
            "recurring plan (extras)",
            lambda: send(
                client.post(
                    f"{API}/m/{merchant_id}/recurring-plans",
                    headers=headers,
                    json={
                        "customer_id": customers[0]["id"],
                        "title": (recurring_item or {}).get("name") or "Monthly essentials",
                        "recurring_interval": "monthly",
                        "qty": 1,
                        "unit_price_paise": int(
                            (recurring_item or {}).get("base_price_paise") or 120000
                        ),
                        "next_due_date": date.today().isoformat() + "T09:00:00",
                    },
                ),
                "recurring plan",
            ),
        )
        if plan:
            billed = await attempt(
                "bill recurring plan (extras)",
                lambda pid=plan["id"]: send(
                    client.post(
                        f"{API}/m/{merchant_id}/recurring-plans/{pid}/bill-now",
                        headers=headers,
                        json={},
                    ),
                    "bill now",
                ),
            )
            if billed and billed.get("id"):
                order_ids.append(billed["id"])
                forced_order_days[billed["id"]] = min(rng.randint(25, 45), business["age_days"])

    # ---- optional: exercise the rest of the product ----------------------
    if business.get("full"):
        await seed_full_features(
            client,
            headers,
            merchant_id,
            business["slug"],
            created_items,
            customers,
            order_ids,
            gst=bool(business["gst"]),
        )

    # ---- backdate everything ---------------------------------------------
    age = business["age_days"]
    await db.execute("SET session_replication_role = replica")
    day_offsets = order_day_offsets(len(order_ids), age)
    for order_id, bucket_days in zip(order_ids, day_offsets, strict=True):
        days = forced_order_days.get(order_id, bucket_days)
        await shift(db, "orders", "id", order_id, days)
        await shift(db, "order_items", "order_id", order_id, days)
        await shift(db, "slot_bookings", "order_id", order_id, days)
        await shift(db, "order_payments", "order_id", order_id, days)
    for order_id in ledger_ids:
        await shift(db, "customer_ledger_entries", "id", order_id, history_days(age))
    for customer in customers:
        await shift(db, "customers", "id", customer["id"], history_days(age))
    for item in created_items:
        await shift(db, "catalog_items", "id", item["id"], history_days(age))
    for money_id in money_ids:
        await shift(db, "money_entries", "id", money_id, history_days(age))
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

    # Invoice numbers were issued "now" then backdated with the orders. Rebuild
    # them per fiscal year from the backdated invoiced_at so the YY-YY segment
    # matches the history (e.g. KPL/23-24/00007). Park them on unique temporary
    # values first: the (merchant_id, invoice_number) index is immediate.
    await db.execute(
        """
        UPDATE orders
           SET invoice_number = 'TMP-' || id::text
         WHERE invoice_number IS NOT NULL
           AND merchant_id IN (SELECT id FROM merchants WHERE slug LIKE 'demo-%')
        """
    )
    await db.execute(
        """
        WITH shop AS (
            SELECT m.id,
                   left(coalesce(nullif(
                       string_agg(left(upper(w), 1), '' ORDER BY ord)
                       FILTER (WHERE w ~ '[A-Za-z0-9]'), ''), 'INV'), 4) AS prefix
              FROM merchants m
              CROSS JOIN LATERAL unnest(
                  regexp_split_to_array(btrim(m.display_name), '\\s+')
              ) WITH ORDINALITY AS t(w, ord)
             WHERE m.slug LIKE 'demo-%'
             GROUP BY m.id
        ), dated AS (
            SELECT o.id, o.merchant_id, s.prefix,
                   (o.invoiced_at AT TIME ZONE 'Asia/Kolkata') AS local_at
              FROM orders o JOIN shop s ON s.id = o.merchant_id
             WHERE o.invoice_number IS NOT NULL
        ), numbered AS (
            SELECT d.id, d.prefix,
                   CASE WHEN extract(month FROM d.local_at) >= 4
                        THEN extract(year FROM d.local_at)::int
                        ELSE extract(year FROM d.local_at)::int - 1 END AS fy_start,
                   row_number() OVER (
                       PARTITION BY d.merchant_id,
                           CASE WHEN extract(month FROM d.local_at) >= 4
                                THEN extract(year FROM d.local_at)::int
                                ELSE extract(year FROM d.local_at)::int - 1 END
                       ORDER BY d.local_at, d.id
                   ) AS seq
              FROM dated d
        )
        UPDATE orders o
           SET invoice_number = n.prefix || '/'
               || lpad((n.fy_start % 100)::text, 2, '0') || '-'
               || lpad(((n.fy_start + 1) % 100)::text, 2, '0') || '/'
               || lpad(n.seq::text, 5, '0')
          FROM numbered n
         WHERE n.id = o.id
        """
    )
    await db.execute(
        """
        UPDATE merchant_finance_profiles
           SET next_invoice_seq = 10000, invoice_seq_fiscal_year = NULL
         WHERE merchant_id IN (SELECT id FROM merchants WHERE slug LIKE 'demo-%')
        """
    )

    # One upcoming blocked window for the timeline's "Block Time" demo.
    block_day = (datetime.now(ZoneInfo("Asia/Kolkata")) + timedelta(days=3)).replace(
        hour=15, minute=0, second=0, microsecond=0
    )
    await attempt(
        "blocked time",
        lambda: send(
            client.post(
                f"{API}/m/{merchant_id}/schedule/block",
                headers=headers,
                json={
                    "starts_at": block_day.isoformat(),
                    "ends_at": (block_day + timedelta(hours=1)).isoformat(),
                    "note": "Lunch break",
                },
            ),
            "block",
        ),
    )

    if takes_bookings:
        await seed_upcoming_bookings(client, headers, merchant_id, created_items)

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
    if business.get("closed"):
        # Last step on purpose: the shop's public orders above were seeded
        # while open; now it demos the visible-closed storefront state.
        await attempt(
            "close demo shop",
            lambda: send(
                client.patch(
                    f"{API}/m/{merchant_id}/settings",
                    headers=headers,
                    json={"storefront": {"is_live": False}},
                ),
                "close shop",
            ),
        )
    await db.execute("SET session_replication_role = origin")
    return (
        f"seeded: {business['slug']} ({len(created_items)} items, "
        f"{len(customers)} customers, {len(order_ids)} orders, plan {plan_code}"
        + (f", {len(order_failures)} orders failed: {sorted(set(order_failures))}" if order_failures else "")
        + ")"
    )


DEMO_DOC_PATH = Path(__file__).resolve().parents[2] / "docs" / "reference" / "demo-data.md"


async def write_demo_doc() -> None:
    """Render docs/reference/demo-data.md from what is actually seeded."""
    async with await psycopg.AsyncConnection.connect(
        DSN, autocommit=True, row_factory=dict_row
    ) as db:
        summary_cursor = await db.execute(
            """
            SELECT m.id, m.slug, m.display_name, u.primary_email,
                   ms.plan_code, ms.billing_interval, ms.status,
                   (SELECT count(*) FROM catalog_items i
                     WHERE i.merchant_id = m.id AND i.deleted_at IS NULL) AS items,
                   (SELECT count(*) FROM catalog_items i
                     WHERE i.merchant_id = m.id AND i.deleted_at IS NULL
                       AND i.timing_mode = 'exact_slot') AS slot_items,
                   (SELECT count(*) FROM catalog_items i
                     WHERE i.merchant_id = m.id AND i.deleted_at IS NULL
                       AND i.timing_mode = 'date_window') AS window_items,
                   (SELECT count(*) FROM catalog_items i
                     WHERE i.merchant_id = m.id AND i.deleted_at IS NULL
                       AND i.billing_cadence = 'recurring') AS plan_items,
                   (SELECT count(*) FROM catalog_items i
                     WHERE i.merchant_id = m.id AND i.deleted_at IS NULL
                       AND i.fulfillment_type = 'digital') AS digital_items,
                   (SELECT count(*) FROM catalog_items i
                     WHERE i.merchant_id = m.id AND i.deleted_at IS NULL
                       AND i.track_inventory) AS stock_items,
                   (SELECT count(*) FROM customers c WHERE c.merchant_id = m.id) AS customers,
                   (SELECT count(*) FROM orders o WHERE o.merchant_id = m.id) AS orders,
                   (SELECT count(*) FROM recurring_plans r WHERE r.merchant_id = m.id) AS plans,
                   (SELECT count(*) FROM slot_bookings b WHERE b.merchant_id = m.id) AS bookings,
                   (SELECT count(*) FROM merchant_members mm
                     WHERE mm.merchant_id = m.id AND mm.is_active) AS members,
                   EXISTS (SELECT 1 FROM merchant_finance_profiles f
                            WHERE f.merchant_id = m.id AND f.gst_enabled) AS gst
              FROM merchants m
              JOIN merchant_subscriptions ms ON ms.merchant_id = m.id
              LEFT JOIN merchant_members owner
                ON owner.merchant_id = m.id AND owner.role = 'owner' AND owner.is_active
              LEFT JOIN users u ON u.id = owner.user_id
             WHERE m.slug LIKE 'demo-%'
             ORDER BY m.slug
            """
        )
        shops = await summary_cursor.fetchall()

        item_cursor = await db.execute(
            """
            SELECT i.merchant_id, i.name, i.timing_mode, i.duration_mins,
                   i.recurring_interval, i.variant_options, i.fulfillment_type,
                   i.track_inventory, i.daily_capacity_limit
              FROM catalog_items i
              JOIN merchants m ON m.id = i.merchant_id
             WHERE m.slug LIKE 'demo-%' AND i.deleted_at IS NULL
             ORDER BY i.created_at ASC
            """
        )
        item_rows = await item_cursor.fetchall()

        addon_cursor = await db.execute(
            """
            SELECT i.merchant_id, i.name, string_agg(g.name, ', ' ORDER BY g.name) AS groups
              FROM catalog_item_modifier_groups im
              JOIN catalog_items i ON i.id = im.item_id
              JOIN catalog_modifier_groups g ON g.id = im.group_id
              JOIN merchants m ON m.id = i.merchant_id
             WHERE m.slug LIKE 'demo-%' AND i.deleted_at IS NULL
             GROUP BY i.merchant_id, i.name
            """
        )
        addon_rows = await addon_cursor.fetchall()

    items_by_shop: dict = {}
    for row in item_rows:
        items_by_shop.setdefault(row["merchant_id"], []).append(row)
    addons_by_shop: dict = {}
    for row in addon_rows:
        addons_by_shop.setdefault(row["merchant_id"], []).append(row)

    def axes(raw) -> str:
        parts = [
            str(axis.get("name") or "Option")
            for axis in raw or []
            if isinstance(axis, dict) and axis.get("values")
        ]
        return " × ".join(parts)

    def mark(flag: bool) -> str:
        return "✓" if flag else "–"

    lines = [
        "# Demo accounts",
        "",
        "Every demo shop is created by `backend/scripts/seed_demo.py` through the real API,",
        "then backdated. All demo logins use the password `DemoPass123!`.",
        "",
        "```bash",
        "cd backend",
        "uv run python scripts/seed_demo.py           # add missing demo shops",
        "uv run python scripts/seed_demo.py --reset   # wipe and rebuild demo shops",
        "uv run python scripts/seed_demo.py --docs    # regenerate this file",
        "```",
        "",
        "## Feature matrix",
        "",
        "| Demo shop | Login | Plan | GST | Bookings | Date windows | Plans | Variants "
        "| Add-ons | Stock | Digital | Team |",
        "| --- | --- | --- | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: |",
    ]
    for shop in shops:
        shop_items = items_by_shop.get(shop["id"], [])
        has_variants = any(axes(item["variant_options"]) for item in shop_items)
        has_addons = bool(addons_by_shop.get(shop["id"]))
        lines.append(
            f"| {shop['display_name']} | `{shop['slug']}` "
            f"| {shop['plan_code']} ({shop['billing_interval']}) "
            f"| {mark(shop['gst'])} | {mark(shop['slot_items'] > 0)} "
            f"| {mark(shop['window_items'] > 0)} "
            f"| {mark(shop['plan_items'] > 0 or shop['plans'] > 0)} "
            f"| {mark(has_variants)} | {mark(has_addons)} "
            f"| {mark(shop['stock_items'] > 0)} | {mark(shop['digital_items'] > 0)} "
            f"| {mark(shop['members'] > 1)} |"
        )

    lines += ["", "## Shop details", ""]
    for shop in shops:
        shop_items = items_by_shop.get(shop["id"], [])
        simple = [
            item
            for item in shop_items
            if item["timing_mode"] == "none" and not item["recurring_interval"]
        ]
        slots = [item for item in shop_items if item["timing_mode"] == "exact_slot"]
        windows = [item for item in shop_items if item["timing_mode"] == "date_window"]
        plans = [item for item in shop_items if item["recurring_interval"]]
        variants = [item for item in shop_items if axes(item["variant_options"])]
        digital = [item for item in shop_items if item["fulfillment_type"] == "digital"]
        stocked = [item for item in shop_items if item["track_inventory"]]
        addons = addons_by_shop.get(shop["id"], [])

        lines += [
            f"### {shop['display_name']}",
            "",
            f"`{shop['slug']}` · {shop['primary_email']} · "
            f"**{shop['plan_code']}** ({shop['billing_interval']}, {shop['status']}) · "
            f"GST {'on' if shop['gst'] else 'off'}",
            "",
        ]
        if simple:
            lines.append(f"- **One-time items**: {len(simple)}")
        if variants:
            lines.append(
                "- **Variants**: "
                + " · ".join(
                    f"{item['name']} ({axes(item['variant_options'])})" for item in variants
                )
            )
        if slots:
            lines.append(
                "- **Time slots**: "
                + " · ".join(
                    f"{item['name']} ({item['duration_mins'] or '?'} min)" for item in slots
                )
            )
        if windows:
            lines.append(
                "- **Date windows**: "
                + " · ".join(
                    f"{item['name']}"
                    + (
                        f" (max {item['daily_capacity_limit']}/day)"
                        if item["daily_capacity_limit"]
                        else ""
                    )
                    for item in windows
                )
            )
        if plans:
            lines.append(
                "- **Subscriptions**: "
                + " · ".join(
                    f"{item['name']} ({item['recurring_interval']})" for item in plans
                )
            )
        if addons:
            lines.append(
                "- **Add-ons**: "
                + " · ".join(f"{row['name']} ({row['groups']})" for row in addons)
            )
        if digital:
            lines.append("- **Digital delivery**: " + " · ".join(i["name"] for i in digital))
        if stocked:
            lines.append(f"- **Stock tracked**: {len(stocked)} items")
        lines.append(
            f"- **History**: {shop['customers']} customers · {shop['orders']} orders · "
            f"{shop['bookings']} bookings · {shop['plans']} plans"
        )
        lines.append("")

    lines += [
        "## Notes",
        "",
        "- **Bookings**: shops with `Time Slot` items also get future appointments, so the",
        "  Schedule page and the Home timeline have something to show on day one.",
        "- **Subscriptions**: recurring items spawn `recurring_plans` when an order is",
        "  accepted. The superstore has a plan due today, so `Bills due -> Generate all`",
        "  can be tried immediately.",
        "- **Variants & add-ons**: option groups are shared across a shop's items.",
        "  Variant axes (weight, size, colour, ...) price each combination; add-ons are",
        "  single-choice or multi-select groups with their own price per option, and",
        "  required groups (sugar, flavour, ...) must be picked before checkout.",
        "- **Pricing**: some items carry an MRP above the selling price, so the",
        "  storefront shows the strike-through price alongside it.",
        "- **Stock**: stocked items carry stock levels and an append-only stock ledger.",
        "- **GST**: only shops marked `✓` charge tax; the rest keep GST off so the",
        "  simple bill flow is also represented.",
        "- **Order states**: every demo shop has requested, accepted, completed and",
        "  cancelled orders, with full, partial and no payments.",
        "- **Full-feature shop**: `demo-superstore` additionally has digital delivery,",
        "  ask-price and starts-from items, add-ons, staff, blocked time, invoices,",
        "  recurring bills, a verified UPI claim and a pending payment request waiting",
        "  for review.",
        "",
    ]
    DEMO_DOC_PATH.write_text("\n".join(lines), encoding="utf-8")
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
    gst: bool = False,
) -> None:
    """One shop that touches everything: add-ons, digital goods, stock,
    invoice, recurring bill, storefront orders with verified and pending UPI
    claims, and staff."""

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
                        "fulfillment_type": "physical",
                        "pricing_mode": "fixed",
                        "billing_cadence": "one_time",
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
                    "fulfillment_type": "digital",
                    "pricing_mode": "fixed",
                    "billing_cadence": "one_time",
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

    tracked = next((row for row in items if row.get("track_inventory")), items[0] if items else None)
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

    invoice_order = None
    for order_id in order_ids:
        detail = await attempt(
            "order detail",
            lambda oid=order_id: send(
                client.get(f"{API}/m/{merchant_id}/orders/{oid}", headers=headers), "detail"
            ),
        )
        if not detail:
            continue
        if detail.get("order_status") == "accepted":
            completed = await attempt(
                "complete for invoice",
                lambda oid=order_id: send(
                    client.post(
                        f"{API}/m/{merchant_id}/orders/{oid}/actions/complete",
                        headers=headers,
                        json={},
                    ),
                    "complete",
                ),
            )
            if completed:
                invoice_order = order_id
                break
        elif detail.get("order_status") == "completed" and not detail.get("invoice_number"):
            invoice_order = order_id
            break
    if invoice_order:
        invoice_detail = await attempt(
            "invoice detail",
            lambda: send(
                client.get(f"{API}/m/{merchant_id}/orders/{invoice_order}", headers=headers),
                "detail",
            ),
        )
        if invoice_detail and not invoice_detail.get("invoice_number"):
            await attempt(
                "finalize invoice",
                lambda: send(
                    client.post(
                        f"{API}/m/{merchant_id}/orders/{invoice_order}/invoice",
                        headers=headers,
                        json={"is_gst_invoice": gst},
                    ),
                    "invoice",
                ),
            )

    if customers:
        # One plan due today so "Bills due / Generate all" lights up on Home,
        # one upcoming and one further out.
        for offset, title in ((0, "Monthly grocery box"), (5, "Weekly yoga batch"), (21, "Milk delivery")):
            await attempt(
                f"recurring plan {title}",
                lambda o=offset, t=title: send(
                    client.post(
                        f"{API}/m/{merchant_id}/recurring-plans",
                        headers=headers,
                        json={
                            "customer_id": customers[0]["id"],
                            "title": t,
                            "recurring_interval": "monthly",
                            "qty": 1,
                            "unit_price_paise": 120000,
                            "next_due_date": (date.today() + timedelta(days=o)).isoformat()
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
            if row.get("timing_mode") == "none"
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

        # Second storefront order: leave this UPI claim pending so the
        # Payment Requests highlight has something to review immediately.
        pending_sent = await attempt(
            "pending-claim storefront order",
            lambda: send(
                client.post(
                    f"{API}/public/s/{slug}/orders",
                    json={
                        "buyer_name": "Meera Pending Claim",
                        "buyer_phone": "+919999000444",
                        "lines": [{"item_id": sellable["id"], "qty": 1}],
                    },
                ),
                "storefront order",
            ),
        )
        if pending_sent:
            pending_token = (
                str(pending_sent.get("tracking_url", "")).rstrip("/").split("/")[-1]
            )
            pending_tracked = await attempt(
                "tracked pending order",
                lambda: send(
                    client.get(f"{API}/public/o/{pending_token}"), "tracked order"
                ),
            )
            pending_due = int((pending_tracked or {}).get("balance_due_paise") or 0)
            if pending_due > 0:
                await attempt(
                    "pending payment claim",
                    lambda: send(
                        client.post(
                            f"{API}/public/o/{pending_token}/claim",
                            json={
                                "amount_paise": pending_due,
                                "payment_mode": "upi",
                                "utr_reference": "DEMO87654321",
                            },
                        ),
                        "claim",
                    ),
                )

    window_item = next(
        (row for row in public.get("items", []) if row.get("timing_mode") == "date_window"),
        None,
    )
    if window_item:
        await attempt(
            "date-window order",
            lambda: send(
                client.post(
                    f"{API}/public/s/{slug}/orders",
                    json={
                        "buyer_name": "Window Customer",
                        "buyer_phone": "+919999000222",
                        "lines": [
                            {
                                "item_id": window_item["id"],
                                "qty": 1,
                                "timing_mode": "date_window",
                                "preferred_date": (date.today() + timedelta(days=2)).isoformat(),
                                "preferred_window": "morning",
                            }
                        ],
                    },
                ),
                "date-window order",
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
    parser.add_argument("--only", help="seed only one demo slug (fast iteration)")
    parser.add_argument(
        "--docs",
        action="store_true",
        help="write docs/reference/demo-data.md from the already-seeded database",
    )
    args = parser.parse_args()

    if args.docs:
        await write_demo_doc()
        print(f"wrote {DEMO_DOC_PATH}")
        return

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

            # Cascades are suppressed in replica mode, so rows that belong to
            # the deleted shops are still around. Prune every single-column FK
            # to merchants now, or the worker's usage rollup trips over them.
            fk_rows = await (
                await db.execute(
                    """
                    SELECT n.nspname AS schema_name, rel.relname AS table_name,
                           a.attname AS column_name
                    FROM pg_constraint c
                    JOIN pg_class rel ON rel.oid = c.conrelid
                    JOIN pg_namespace n ON n.oid = rel.relnamespace
                    JOIN unnest(c.conkey) AS k(attnum) ON true
                    JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = k.attnum
                    WHERE c.contype = 'f'
                      AND c.confrelid = 'merchants'::regclass
                      AND array_length(c.conkey, 1) = 1
                    """
                )
            ).fetchall()
            for schema_name, table_name, column_name in fk_rows:
                await db.execute(
                    sql.SQL(
                        "DELETE FROM {} WHERE {} IS NOT NULL "
                        "AND {} NOT IN (SELECT id FROM merchants)"
                    ).format(
                        sql.Identifier(schema_name, table_name),
                        sql.Identifier(column_name),
                        sql.Identifier(column_name),
                    )
                )
            await db.execute("SET session_replication_role = origin")

            # Prune media folders of merchants that no longer exist.
            live_cursor = await db.execute("SELECT id FROM merchants")
            live = {str(row[0]) for row in await live_cursor.fetchall()}
            media_root = get_settings().local_media_path / "merchant"
            if media_root.is_dir():
                for path in media_root.iterdir():
                    if path.is_dir() and path.name not in live:
                        shutil.rmtree(path, ignore_errors=True)
            print("demo shops removed")

        selected = [
            business
            for business in BUSINESSES
            if not args.only or business["slug"] == args.only
        ]
        # The seeder registers one account per demo shop from a single
        # in-process client, so the per-IP register limit (10/hour) would
        # stop a full run at the 11th shop. Relax the limiter on this
        # process's own app instance only; a deployed API server is a
        # separate process and keeps its limits.
        #
        # The published demo password appears in known breach corpora, so the
        # HIBP check would reject every new demo registration with
        # 400 PASSWORD_BREACHED and the login fallback would then 401.
        # Relax that check on this process's app instance only: this is a
        # public, documented demo credential, and a deployed API server is a
        # separate process that keeps the check for real signups.
        #
        # Demo owners stay unverified (their verification emails go nowhere),
        # but inviting team members requires a verified owner, so the
        # superstore helper invite would always be skipped. Relax that gate
        # on this process's app instance only, for the same reason.
        get_settings().password_breach_check_enabled = False
        get_settings().email_verification_required = False
        if get_settings().app_env != "production":
            get_settings().auth_rate_limit_enabled = False
        async with app.router.lifespan_context(app):
            transport = httpx.ASGITransport(app=app)
            async with httpx.AsyncClient(
                transport=transport, base_url="http://seed.local"
            ) as client:
                # Phase 1: every account and merchant first, so logins exist
                # even if seeding one shop fails later. One shop's failure
                # must never abort the rest of the run: collect and report.
                failures: list[str] = []
                accounts = []
                for business in selected:
                    try:
                        accounts.append((business, await open_business(client, business)))
                    except Exception:
                        failures.append(f"{business['slug']} (account)")
                        traceback.print_exc()
                # Phase 2: fill each new shop with its history.
                for business, account in accounts:
                    if account is None:
                        print(f"skipped (already exists): {business['slug']}")
                        continue
                    headers, merchant_id = account
                    try:
                        print(await seed_business(client, db, business, headers, merchant_id))
                    except Exception:
                        failures.append(business["slug"])
                        print(f"seed failed for {business['slug']}; continuing", flush=True)
                        traceback.print_exc()
                if failures:
                    print(f"seed failures ({len(failures)}): {', '.join(failures)}", flush=True)

        # The founder dashboard reads merchant_usage_snapshots, which normally
        # only the worker refreshes - a freshly seeded database would show zero
        # sales until the worker ran. Refresh them so demo data and dashboard
        # agree immediately.
        result = await refresh_usage_snapshots(db, get_settings())
        print(f"usage snapshots refreshed ({result['merchants']} merchants)")

    if failures:
        raise SystemExit(f"seed completed with {len(failures)} failed shop(s): {', '.join(failures)}")

    print("\nDemo logins (password: DemoPass123!):")
    for business in BUSINESSES:
        if args.only and business["slug"] != args.only:
            continue
        print(f"  {business['email']:<28} {business['name']}")


if __name__ == "__main__":
    asyncio.run(main())
