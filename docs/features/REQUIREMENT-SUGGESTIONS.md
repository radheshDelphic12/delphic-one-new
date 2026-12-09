# Requirement suggestions + standard tech stacks

Written 2026-12-09. Local, not pushed.

## What it does
1. **Profiles box** on a requirement: profiles already in our database that match its tech stack, best match first (match %), with where each came from (Vendor: X / Market: direct / Market: LinkedIn) and our POC (vendor owner for a vendor's profile, the recruiter who added a market profile).
2. **Vendors box**: vendors whose tech stack likely covers the requirement, same ranking and POC.
3. **Checked / Skip / Ignore** on every row. A marked row leaves the list (Show marked + Undo bring it back). Stored per requirement in `requirement_match_marks`.
4. **Standard tech stack names**: one catalogue (`server/src/lib/skills.js`) with aliases. `python`/`PYTHON` -> Python, "Dot net" -> .NET / ASP.NET. The picker (SkillPicker) saves the standard name; the vendor form now uses it instead of comma text; the API normalises vendor_specializations on save.
5. **Admin clean-up**: Accounts list > "Standardise tech stacks" (admin) shows a before/after preview, then updates every vendor. Run it once on prod after deploy.

## Match score
Skills 70% (primary weight 3, secondary 1; implied skills such as MERN -> React get 0.85 credit), experience 20%, notice 10%; missing parts are left out. Minimum 25%.

## Files
Server: `lib/skills.js`, `modules/matching/*`, migration `20261231360000_requirement_match_marks`, routes under `/api/v1/match-suggestions`, tests `tests/matching-suggestions.test.js`.
Client: `lib/skillNames.js`, `components/ui/SkillPicker.jsx`, `pages/requirements/MatchSuggestions.jsx`, `pages/accounts/StandardiseTechDrawer.jsx`.
