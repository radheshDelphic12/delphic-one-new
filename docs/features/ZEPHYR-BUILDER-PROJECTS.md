# Zephyr: builder projects (sale / purchase / rent) with vendors

Built 2026-12-21 on `super_admin_branch`, local, not pushed. Migration `20261231630000_zephyr_builder_listings` (additive).

## What it is
Zephyr can track the projects of different **builders** that it lists for **sale, purchase or rent**, the **units** on offer (asking price / rent), the **vendors involved**, and what Zephyr earns on each closed deal.

- **Builder** = a Client / Vendor party of the new type `builder` (`ZxParty.kind = 'builder'`). Added under Client / Vendor > Builders, or quickly from Properties > Builders.
- **Project** = a property with `listing_type` `sale | purchase | rent` (default `own` = Zephyr's own property, nothing changes for existing rows), a `builder_party_id`, RERA number and possession date.
- **How Zephyr earns** (`deal_mode`), chosen per project:
  - `commission`: Zephyr lists the builder's units. Units are `third_party`. A deal posts only the commission (deal value x commission %) as revenue (service type real_estate_consulting, category "Commission income"), no cost of property. Realized profit = commission - selling costs.
  - `own_inventory`: Zephyr buys and sells it itself; the existing purchase / trading flow applies unchanged.
- **Deals**: the existing sale flow (`POST /properties/:id/sales`) is the "Record deal" button on a commission project. For a rent listing the unit becomes `rented` (no lease) and the project stays open; for sale / purchase the unit becomes `sold` (the project closes when none is left). Reversing a deal restores the unit and voids the ledger entry.
- **Vendors involved**: `ZxPropertyVendor` (vendor party + what they do: legal, contractor, interiors...). Only parties of kind vendor / both; no duplicate vendor + role.
- **Portfolio figures** (Properties summary, Portfolio tab) count only `own_inventory` properties, so listed builder projects do not inflate Zephyr's investment or valuation.

## Where to find it
Properties > **Builders** tab (builder table with projects, units, deals, deal value, earned; project list with Listing / Builder filters). Project page > Overview shows the Builder project card and Vendors involved; Units shows the asking price / rent.

## API (all under /api/v1/zephyr)
`GET /properties/builders`, `GET /properties?builders_only=yes&listing_type=&builder_party_id=&deal_mode=`, `POST /properties/:id/vendors`, `DELETE /properties/:id/vendors/:vid`; property create / update accept `builder_party_id, listing_type, deal_mode, commission_pct, rera_number, possession_date`; units accept `list_price, list_rent`.

## Rules
- A commission project needs a listing type other than `own` and a commission % above 0; the builder must be a party of type Builder.
- A builder is never offered as a vendor (work orders, people) or a buyer.
- Tests: `server/tests/zephyr-builder-listings.test.js`.
