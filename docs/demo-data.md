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
| Jyotish Kendra | `demo-astrologer` | shop_pro (yearly) | – | ✓ | – | – | ✓ | – | ✓ | – | – |
| Sweet Crumb Bakery | `demo-bakery` | solo (quarterly) | – | – | ✓ | – | ✓ | – | ✓ | – | – |
| Kulhad Chai Corner | `demo-chai` | solo (quarterly) | – | – | – | – | – | ✓ | ✓ | – | – |
| Arogya Family Clinic | `demo-clinic` | trial_90d (free) | – | ✓ | – | ✓ | – | – | ✓ | – | – |
| Trend Threads | `demo-garments` | solo (yearly) | ✓ | – | – | – | ✓ | – | ✓ | – | – |
| Kumar Hardware & Electricals | `demo-hardware` | free_basic (free) | ✓ | ✓ | – | – | ✓ | – | ✓ | – | – |
| Peace Within Healing | `demo-healer` | free_basic (free) | – | ✓ | – | ✓ | ✓ | – | ✓ | – | – |
| Sharma Kirana Store | `demo-kirana` | shop_pro (yearly) | ✓ | – | – | – | ✓ | – | ✓ | – | – |
| Fresh Fold Laundry | `demo-laundry` | trial_90d (free) | – | – | – | ✓ | ✓ | – | ✓ | – | – |
| QuickFix Mobile Repair | `demo-mobile` | free_basic (free) | – | – | – | – | ✓ | – | ✓ | – | – |
| Glow by Aarohi | `demo-nails` | trial_90d (free) | – | ✓ | – | – | ✓ | – | ✓ | – | – |
| Shree Medicals | `demo-pharmacy` | shop_pro (yearly) | ✓ | – | – | – | ✓ | – | ✓ | – | – |
| Boost Social Studio | `demo-promoter` | solo (quarterly) | ✓ | ✓ | – | ✓ | ✓ | – | ✓ | – | – |
| Style Zone Salon | `demo-salon` | solo (yearly) | ✓ | ✓ | – | ✓ | ✓ | – | ✓ | – | – |
| Jain Stationery Mart | `demo-stationery` | free_basic (free) | – | – | – | – | ✓ | – | – | – | – |
| Chawla Supermart | `demo-superstore` | shop_pro (yearly) | ✓ | – | – | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| Perfect Fit Tailors | `demo-tailor` | trial_90d (free) | – | – | – | – | ✓ | – | ✓ | – | – |
| Ghar Ka Tiffin | `demo-tiffin` | shop_pro (quarterly) | ✓ | – | – | ✓ | ✓ | – | – | – | – |
| Bright Minds Coaching | `demo-tuition` | solo (yearly) | – | ✓ | – | ✓ | – | – | ✓ | – | – |
| Yadav Fruit & Vegetable Cart | `demo-vegetables` | free_basic (free) | – | – | – | – | ✓ | – | ✓ | – | – |

## Shop details

### Jyotish Kendra

`demo-astrologer` · astrologer@demo.mystore.dev · **shop_pro** (yearly, active) · GST off

- **Products / services**: 4 simple items
- **Variants**: Gemstone Ring (Stone)
- **Time slots**: Gemstone Consultation (20 min) · Kundli Reading (45 min) · Matchmaking (30 min)
- **Stock tracked**: 3 items
- **History**: 13 customers · 52 orders · 52 bookings · 0 plans

### Sweet Crumb Bakery

`demo-bakery` · bakery@demo.mystore.dev · **solo** (quarterly, active) · GST off

- **Products / services**: 6 simple items
- **Variants**: Fresh Cream Vanilla (Weight) · Chocolate Truffle (Weight)
- **Date windows**: Custom Photo Cake (max 5/day)
- **Stock tracked**: 3 items
- **History**: 16 customers · 32 orders · 13 bookings · 0 plans

### Kulhad Chai Corner

`demo-chai` · chai@demo.mystore.dev · **solo** (quarterly, active) · GST off

- **Products / services**: 7 simple items
- **Add-ons**: Masala Chai (Add-ons, Sugar)
- **Stock tracked**: 2 items
- **History**: 11 customers · 19 orders · 0 bookings · 0 plans

### Arogya Family Clinic

`demo-clinic` · clinic@demo.mystore.dev · **trial_90d** (free, trialing) · GST off

- **Products / services**: 3 simple items
- **Time slots**: General Consultation (20 min) · Follow-up Visit (10 min) · Home Visit (60 min)
- **Subscriptions**: Monthly Health Plan (monthly)
- **Stock tracked**: 2 items
- **History**: 10 customers · 20 orders · 22 bookings · 5 plans

### Trend Threads

`demo-garments` · garments@demo.mystore.dev · **solo** (yearly, active) · GST on

- **Products / services**: 6 simple items
- **Variants**: Cotton Kurta (Size × Colour) · Graphic Tee (Size × Colour)
- **Stock tracked**: 3 items
- **History**: 14 customers · 29 orders · 0 bookings · 0 plans

### Kumar Hardware & Electricals

`demo-hardware` · hardware@demo.mystore.dev · **free_basic** (free, active) · GST on

- **Products / services**: 7 simple items
- **Variants**: PVC Pipe 1 inch (Length) · Door Hinge (Pack) · Switch Socket (Pack)
- **Time slots**: Wiring Visit (60 min)
- **Stock tracked**: 2 items
- **History**: 15 customers · 61 orders · 22 bookings · 0 plans

### Peace Within Healing

`demo-healer` · healer@demo.mystore.dev · **free_basic** (free, active) · GST off

- **Products / services**: 3 simple items
- **Variants**: Crystal Set (Set)
- **Time slots**: Chakra Balancing (45 min) · Reiki Session (60 min) · Distance Healing (30 min)
- **Subscriptions**: Monthly Healing Circle (monthly)
- **Stock tracked**: 2 items
- **History**: 17 customers · 33 orders · 28 bookings · 14 plans

### Sharma Kirana Store

`demo-kirana` · kirana@demo.mystore.dev · **shop_pro** (yearly, active) · GST on

- **Products / services**: 8 simple items
- **Variants**: Basmati Rice (Weight) · Toor Dal (Weight)
- **Stock tracked**: 2 items
- **History**: 18 customers · 45 orders · 0 bookings · 0 plans

### Fresh Fold Laundry

`demo-laundry` · laundry@demo.mystore.dev · **trial_90d** (free, trialing) · GST off

- **Products / services**: 6 simple items
- **Variants**: Curtain Dry Clean (Size) · Wash & Fold (Weight)
- **Subscriptions**: Monthly Laundry Plan (monthly)
- **Stock tracked**: 1 items
- **History**: 16 customers · 18 orders · 0 bookings · 4 plans

### QuickFix Mobile Repair

`demo-mobile` · mobile@demo.mystore.dev · **free_basic** (free, active) · GST off

- **Products / services**: 6 simple items
- **Variants**: Screen Replacement (Model)
- **Stock tracked**: 1 items
- **History**: 16 customers · 18 orders · 0 bookings · 0 plans

### Glow by Aarohi

`demo-nails` · nails@demo.mystore.dev · **trial_90d** (free, trialing) · GST off

- **Products / services**: 2 simple items
- **Variants**: Bridal Mehendi (Coverage) · Gel Polish (Shade) · Nail Extensions (Style)
- **Time slots**: Bridal Mehendi (180 min) · Party Mehendi (30 min) · Gel Polish (45 min) · Nail Extensions (90 min)
- **Stock tracked**: 1 items
- **History**: 13 customers · 20 orders · 29 bookings · 0 plans

### Shree Medicals

`demo-pharmacy` · pharmacy@demo.mystore.dev · **shop_pro** (yearly, active) · GST on

- **Products / services**: 8 simple items
- **Variants**: Paracetamol 500 mg (Pack) · Cough Syrup (Size)
- **Stock tracked**: 4 items
- **History**: 13 customers · 40 orders · 0 bookings · 0 plans

### Boost Social Studio

`demo-promoter` · promoter@demo.mystore.dev · **solo** (quarterly, active) · GST on

- **Products / services**: 2 simple items
- **Variants**: Monthly Growth Pack (Months) · Reel Promotion (Reach Pack)
- **Time slots**: YouTube Shoutout (60 min) · Instagram Story Promo (20 min) · Reel Promotion (30 min)
- **Subscriptions**: Monthly Growth Pack (monthly)
- **Stock tracked**: 2 items
- **History**: 18 customers · 20 orders · 26 bookings · 5 plans

### Style Zone Salon

`demo-salon` · salon@demo.mystore.dev · **solo** (yearly, active) · GST on

- **Products / services**: 3 simple items
- **Variants**: Haircut (Style)
- **Time slots**: Hair Colour (60 min) · Haircut (45 min)
- **Subscriptions**: Monthly Grooming Membership (monthly)
- **Stock tracked**: 1 items
- **History**: 16 customers · 40 orders · 29 bookings · 8 plans

### Jain Stationery Mart

`demo-stationery` · stationery@demo.mystore.dev · **free_basic** (free, active) · GST off

- **Products / services**: 6 simple items
- **Variants**: Gel Pen (Pack)
- **History**: 11 customers · 18 orders · 0 bookings · 0 plans

### Chawla Supermart

`demo-superstore` · superstore@demo.mystore.dev · **shop_pro** (yearly, active) · GST on

- **Products / services**: 9 simple items
- **Variants**: Sunflower Oil (Pack) · Soap (Pack)
- **Add-ons**: Celebration Gift Box (Add-ons)
- **Digital delivery**: Digital Menu Card Template
- **Stock tracked**: 5 items
- **History**: 18 customers · 55 orders · 0 bookings · 3 plans

### Perfect Fit Tailors

`demo-tailor` · tailor@demo.mystore.dev · **trial_90d** (free, trialing) · GST off

- **Products / services**: 6 simple items
- **Variants**: Blouse Stitching (Size)
- **Stock tracked**: 2 items
- **History**: 12 customers · 18 orders · 0 bookings · 0 plans

### Ghar Ka Tiffin

`demo-tiffin` · tiffin@demo.mystore.dev · **shop_pro** (quarterly, active) · GST on

- **Products / services**: 5 simple items
- **Variants**: Extra Roti (Count)
- **Subscriptions**: Monthly Lunch Plan (monthly)
- **History**: 15 customers · 24 orders · 0 bookings · 5 plans

### Bright Minds Coaching

`demo-tuition` · tuition@demo.mystore.dev · **solo** (yearly, active) · GST off

- **Products / services**: 3 simple items
- **Time slots**: Science - Class 10 (60 min) · Spoken English (45 min) · Maths - Class 10 (60 min)
- **Subscriptions**: Science - Class 10 (monthly) · Maths - Class 10 (monthly)
- **Stock tracked**: 1 items
- **History**: 13 customers · 24 orders · 36 bookings · 14 plans

### Yadav Fruit & Vegetable Cart

`demo-vegetables` · vegetables@demo.mystore.dev · **free_basic** (free, active) · GST off

- **Products / services**: 7 simple items
- **Variants**: Shimla Apple (Weight) · Tomato (Weight) · Onion (Weight) · Potato (Weight) · Banana (Pack)
- **Stock tracked**: 3 items
- **History**: 15 customers · 18 orders · 0 bookings · 0 plans

## Notes

- **Bookings**: shops with `Time Slot` items also get future appointments, so the
  Schedule page and the Home timeline have something to show on day one.
- **Subscriptions**: recurring items spawn `recurring_plans` when an order is
  confirmed. The superstore has a plan due today, so `Bills due -> Generate all`
  can be tried immediately.
- **Stock**: stocked items carry stock levels and an append-only stock ledger.
- **GST**: only shops marked `✓` charge tax; the rest keep GST off so the
  simple bill flow is also represented.
- **Full-feature shop**: `demo-superstore` additionally has digital delivery,
  ask-price and starts-from items, add-ons, staff, blocked time, invoices and
  recurring bills.
