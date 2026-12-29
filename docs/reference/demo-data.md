# Demo accounts

Every demo shop is created by `backend/scripts/seed_demo.py` through the real API,
then backdated. All demo logins use the password `DemoPass123!`.

```bash
cd backend
uv run python scripts/seed_demo.py           # add missing demo shops
uv run python scripts/seed_demo.py --reset   # wipe and rebuild demo shops
uv run python scripts/seed_demo.py --docs    # regenerate this file
```

## Feature matrix

| Demo shop | Login | Plan | GST | Bookings | Date windows | Plans | Variants | Add-ons | Stock | Digital | Team |
| --- | --- | --- | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: |
| Jyotish Kendra | `demo-astrologer` | base_yr_v1 (yearly) | – | ✓ | – | ✓ | ✓ | ✓ | ✓ | – | – |
| Sweet Crumb Bakery | `demo-bakery` | base_qtr_v1 (quarterly) | – | – | ✓ | ✓ | ✓ | ✓ | ✓ | – | – |
| Kulhad Chai Corner | `demo-chai` | base_qtr_v1 (quarterly) | – | – | – | ✓ | – | ✓ | ✓ | – | – |
| Arogya Family Clinic | `demo-clinic` | trial_90_plus_90 (free) | – | ✓ | – | ✓ | – | ✓ | ✓ | – | – |
| Trend Threads | `demo-garments` | base_yr_v1 (yearly) | ✓ | – | – | ✓ | ✓ | ✓ | ✓ | – | – |
| Kumar Hardware & Electricals | `demo-hardware` | micro_free (free) | ✓ | ✓ | – | ✓ | ✓ | ✓ | ✓ | – | – |
| Peace Within Healing | `demo-healer` | micro_free (free) | – | ✓ | – | ✓ | ✓ | ✓ | ✓ | – | – |
| Sharma Kirana Store | `demo-kirana` | base_yr_v1 (yearly) | ✓ | – | – | ✓ | ✓ | ✓ | ✓ | – | – |
| Fresh Fold Laundry | `demo-laundry` | trial_90_plus_90 (free) | – | – | – | ✓ | ✓ | ✓ | ✓ | – | – |
| QuickFix Mobile Repair | `demo-mobile` | micro_free (free) | – | – | – | ✓ | ✓ | ✓ | ✓ | – | – |
| Glow by Aarohi | `demo-nails` | trial_90_plus_90 (free) | – | ✓ | – | ✓ | ✓ | ✓ | – | – | – |
| Shree Medicals | `demo-pharmacy` | base_yr_v1 (yearly) | ✓ | – | – | ✓ | ✓ | ✓ | ✓ | – | – |
| Boost Social Studio | `demo-promoter` | base_qtr_v1 (quarterly) | ✓ | ✓ | – | ✓ | ✓ | ✓ | – | – | – |
| Style Zone Salon | `demo-salon` | base_yr_v1 (yearly) | ✓ | ✓ | – | ✓ | ✓ | ✓ | ✓ | – | – |
| Jain Stationery Mart | `demo-stationery` | micro_free (free) | – | – | – | ✓ | ✓ | ✓ | ✓ | – | – |
| Chawla Supermart | `demo-superstore` | base_yr_v1 (yearly) | ✓ | – | – | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| Perfect Fit Tailors | `demo-tailor` | trial_90_plus_90 (free) | – | – | – | ✓ | ✓ | ✓ | ✓ | – | – |
| Ghar Ka Tiffin | `demo-tiffin` | base_qtr_v1 (quarterly) | ✓ | – | – | ✓ | ✓ | ✓ | ✓ | – | – |
| Bright Minds Coaching | `demo-tuition` | base_yr_v1 (yearly) | – | ✓ | – | ✓ | ✓ | ✓ | ✓ | – | – |
| Yadav Fruit & Vegetable Cart | `demo-vegetables` | micro_free (free) | – | – | – | ✓ | ✓ | ✓ | ✓ | – | – |

## Shop details

### Jyotish Kendra

`demo-astrologer` · astrologer@demo.mystore.dev · **base_yr_v1** (yearly, active) · GST off

- **One-time items**: 5
- **Variants**: Gemstone Ring (Stone)
- **Time slots**: Vastu Visit (60 min) · Satyanarayan Pooja (120 min) · Matchmaking (30 min) · Griha Pravesh Pooja (90 min) · Gemstone Consultation (20 min) · Kundli Reading (45 min)
- **Add-ons**: Satyanarayan Pooja (Pooja add-ons)
- **Stock tracked**: 2 items
- **History**: 21 customers · 55 orders · 71 bookings · 1 plans

### Sweet Crumb Bakery

`demo-bakery` · bakery@demo.mystore.dev · **base_qtr_v1** (quarterly, active) · GST off

- **One-time items**: 11
- **Variants**: Fresh Cream Vanilla (Weight) · Black Forest Cake (Weight) · Red Velvet Cake (Weight) · Chocolate Truffle (Weight)
- **Date windows**: Custom Photo Cake (max 5/day)
- **Add-ons**: Chocolate Truffle (Cake add-ons) · Custom Photo Cake (Flavour, Gift wrap) · Gift Cookie Tin (Gift wrap)
- **Stock tracked**: 3 items
- **History**: 19 customers · 35 orders · 6 bookings · 1 plans

### Kulhad Chai Corner

`demo-chai` · chai@demo.mystore.dev · **base_qtr_v1** (quarterly, active) · GST off

- **One-time items**: 9
- **Add-ons**: Masala Chai (Add-ons, Sugar) · Samosa (Snack add-ons)
- **Stock tracked**: 3 items
- **History**: 19 customers · 22 orders · 0 bookings · 1 plans

### Arogya Family Clinic

`demo-clinic` · clinic@demo.mystore.dev · **trial_90_plus_90** (free, trialing) · GST off

- **One-time items**: 5
- **Time slots**: Follow-up Visit (10 min) · Home Visit (60 min) · General Consultation (20 min)
- **Subscriptions**: Monthly Health Plan (monthly)
- **Add-ons**: General Consultation (Consultation add-ons)
- **Stock tracked**: 2 items
- **History**: 17 customers · 23 orders · 14 bookings · 6 plans

### Trend Threads

`demo-garments` · garments@demo.mystore.dev · **base_yr_v1** (yearly, active) · GST on

- **One-time items**: 6
- **Variants**: Cotton Kurta (Size × Colour) · Graphic Tee (Size × Colour) · Silk Kurta (Size)
- **Add-ons**: Cotton Kurta (Alteration) · Graphic Tee (Gift wrap)
- **Stock tracked**: 4 items
- **History**: 19 customers · 32 orders · 0 bookings · 1 plans

### Kumar Hardware & Electricals

`demo-hardware` · hardware@demo.mystore.dev · **micro_free** (free, downgraded) · GST on

- **One-time items**: 9
- **Variants**: Door Hinge (Pack) · Switch Socket (Pack) · PVC Pipe 1 inch (Length)
- **Time slots**: Fan Installation (30 min) · Wiring Visit (60 min)
- **Add-ons**: Wiring Visit (Service add-ons)
- **Stock tracked**: 4 items
- **History**: 16 customers · 65 orders · 26 bookings · 1 plans

### Peace Within Healing

`demo-healer` · healer@demo.mystore.dev · **micro_free** (free, downgraded) · GST off

- **One-time items**: 4
- **Variants**: Crystal Set (Set)
- **Time slots**: Chakra Balancing (45 min) · Distance Healing (30 min) · Reiki Session (60 min)
- **Subscriptions**: Monthly Healing Circle (monthly)
- **Add-ons**: Reiki Session (Session add-ons)
- **Stock tracked**: 1 items
- **History**: 19 customers · 36 orders · 31 bookings · 7 plans

### Sharma Kirana Store

`demo-kirana` · kirana@demo.mystore.dev · **base_yr_v1** (yearly, active) · GST on

- **One-time items**: 22
- **Variants**: Dove Soap (Pack) · Namkeen Mixture (Weight) · Sugar (Weight) · Sunflower Oil (Pack) · Basmati Rice (Weight) · Toor Dal (Weight) · Atta (Weight)
- **Add-ons**: Basmati Rice (Delivery)
- **Stock tracked**: 11 items
- **History**: 20 customers · 48 orders · 0 bookings · 1 plans

### Fresh Fold Laundry

`demo-laundry` · laundry@demo.mystore.dev · **trial_90_plus_90** (free, trialing) · GST off

- **One-time items**: 6
- **Variants**: Curtain Dry Clean (Size) · Wash & Fold (Weight)
- **Subscriptions**: Monthly Laundry Plan (monthly)
- **Add-ons**: Wash & Fold (Add-ons)
- **Stock tracked**: 4 items
- **History**: 16 customers · 21 orders · 0 bookings · 7 plans

### QuickFix Mobile Repair

`demo-mobile` · mobile@demo.mystore.dev · **micro_free** (free, downgraded) · GST off

- **One-time items**: 9
- **Variants**: Screen Replacement (Model)
- **Add-ons**: Screen Replacement (Repair add-ons)
- **Stock tracked**: 3 items
- **History**: 17 customers · 21 orders · 0 bookings · 1 plans

### Glow by Aarohi

`demo-nails` · nails@demo.mystore.dev · **trial_90_plus_90** (free, trialing) · GST off

- **One-time items**: 2
- **Variants**: Bridal Mehendi (Coverage) · Gel Polish (Shade) · Nail Extensions (Style)
- **Time slots**: Bridal Mehendi (180 min) · Gel Polish (45 min) · Party Mehendi (30 min) · Nail Extensions (90 min)
- **Add-ons**: Gel Polish (Nail add-ons)
- **History**: 21 customers · 23 orders · 32 bookings · 1 plans

### Shree Medicals

`demo-pharmacy` · pharmacy@demo.mystore.dev · **base_yr_v1** (yearly, active) · GST on

- **One-time items**: 10
- **Variants**: Paracetamol 500 mg (Pack) · Cough Syrup (Size)
- **Subscriptions**: Monthly Medicine Refill (monthly)
- **Add-ons**: Paracetamol 500 mg (Delivery)
- **Stock tracked**: 4 items
- **History**: 21 customers · 43 orders · 0 bookings · 7 plans

### Boost Social Studio

`demo-promoter` · promoter@demo.mystore.dev · **base_qtr_v1** (quarterly, active) · GST on

- **One-time items**: 2
- **Variants**: Reel Promotion (Reach Pack) · Monthly Growth Pack (Months)
- **Time slots**: Reel Promotion (30 min) · YouTube Shoutout (60 min) · Instagram Story Promo (20 min)
- **Subscriptions**: Monthly Growth Pack (monthly)
- **Add-ons**: Reel Promotion (Promo add-ons)
- **History**: 13 customers · 21 orders · 19 bookings · 11 plans

### Style Zone Salon

`demo-salon` · salon@demo.mystore.dev · **base_yr_v1** (yearly, active) · GST on

- **One-time items**: 3
- **Variants**: Haircut (Style)
- **Time slots**: Haircut (45 min) · Clean-up (30 min) · Face Massage (20 min) · Hair Colour (60 min)
- **Subscriptions**: Monthly Grooming Membership (monthly)
- **Add-ons**: Hair Colour (Colour add-ons) · Haircut (Hair add-ons)
- **Stock tracked**: 2 items
- **History**: 21 customers · 43 orders · 54 bookings · 11 plans

### Jain Stationery Mart

`demo-stationery` · stationery@demo.mystore.dev · **micro_free** (free, downgraded) · GST off

- **One-time items**: 10
- **Variants**: Gel Pen (Pack)
- **Add-ons**: Gift Wrapping Paper (Gift wrap)
- **Stock tracked**: 4 items
- **History**: 15 customers · 21 orders · 0 bookings · 1 plans

### Chawla Supermart

`demo-superstore` · superstore@demo.mystore.dev · **base_yr_v1** (yearly, active) · GST on

- **One-time items**: 18
- **Variants**: Sunflower Oil (Pack) · Soap (Pack)
- **Add-ons**: Celebration Gift Box (Add-ons) · Festive Sweet Box (Gift wrap)
- **Digital delivery**: Digital Menu Card Template
- **Stock tracked**: 6 items
- **History**: 26 customers · 59 orders · 0 bookings · 4 plans

### Perfect Fit Tailors

`demo-tailor` · tailor@demo.mystore.dev · **trial_90_plus_90** (free, trialing) · GST off

- **One-time items**: 9
- **Variants**: Blouse Stitching (Size)
- **Add-ons**: Shirt Stitching (Add-ons)
- **Stock tracked**: 2 items
- **History**: 20 customers · 21 orders · 0 bookings · 1 plans

### Ghar Ka Tiffin

`demo-tiffin` · tiffin@demo.mystore.dev · **base_qtr_v1** (quarterly, active) · GST on

- **One-time items**: 8
- **Variants**: Extra Roti (Count)
- **Subscriptions**: Monthly Lunch Plan (monthly)
- **Add-ons**: Veg Thali (Thali preferences)
- **Stock tracked**: 3 items
- **History**: 22 customers · 27 orders · 0 bookings · 5 plans

### Bright Minds Coaching

`demo-tuition` · tuition@demo.mystore.dev · **base_yr_v1** (yearly, active) · GST off

- **One-time items**: 2
- **Variants**: Spoken English (Batch) · Maths - Class 10 (Batch)
- **Time slots**: Spoken English (45 min) · Maths - Class 10 (60 min) · Olympiad Prep (90 min) · Science - Class 10 (60 min)
- **Subscriptions**: Maths - Class 10 (monthly) · Science - Class 10 (monthly)
- **Add-ons**: Maths - Class 10 (Class add-ons)
- **Stock tracked**: 1 items
- **History**: 14 customers · 25 orders · 38 bookings · 14 plans

### Yadav Fruit & Vegetable Cart

`demo-vegetables` · vegetables@demo.mystore.dev · **micro_free** (free, downgraded) · GST off

- **One-time items**: 13
- **Variants**: Alphonso Mango (Weight) · Brinjal (Weight) · Onion (Weight) · Shimla Apple (Weight) · Potato (Weight) · Tomato (Weight)
- **Add-ons**: Tomato (Prep)
- **Stock tracked**: 4 items
- **History**: 17 customers · 21 orders · 0 bookings · 1 plans

## Notes

- **Bookings**: shops with `Time Slot` items also get future appointments, so the
  Schedule page and the Home timeline have something to show on day one.
- **Subscriptions**: recurring items spawn `recurring_plans` when an order is
  accepted. The superstore has a plan due today, so `Bills due -> Generate all`
  can be tried immediately.
- **Variants & add-ons**: option groups are shared across a shop's items.
  Variant axes (weight, size, colour, ...) price each combination; add-ons are
  single-choice or multi-select groups with their own price per option, and
  required groups (sugar, flavour, ...) must be picked before checkout.
- **Pricing**: some items carry an MRP above the selling price, so the
  storefront shows the strike-through price alongside it.
- **Stock**: stocked items carry stock levels and an append-only stock ledger.
- **GST**: only shops marked `✓` charge tax; the rest keep GST off so the
  simple bill flow is also represented.
- **Order states**: every demo shop has requested, accepted, completed and
  cancelled orders, with full, partial and no payments.
- **Full-feature shop**: `demo-superstore` additionally has digital delivery,
  ask-price and starts-from items, add-ons, staff, blocked time, invoices,
  recurring bills, a verified UPI claim and a pending payment request waiting
  for review.
