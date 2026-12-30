# CapStone Results Tab

The **Results** tab is where a technician enters calibration results at the instrument and CapStone writes them to the existing Zoho result modules. It is not a new CRM module.

```text
Last updated: 2026-12-29
Status: Proposed — first slice is Certificates only
Related: docs/CAPSTONE_DEVELOPMENT_RULES.md (Future tab rule), docs/WO_TAB_DESIGN.md (Model)
Screens: https://claude.ai/artifact/DtrWFvwTLvbBQbTZPmnPsd (8 screens plus 3b, sample data)
Meter: ESP32 Meter ↔ CapStone Interface, https://claude.ai/artifact/HFMhmNFfXULZNJURzbLH5K
```

---

## Model

```
Deal (the job)
  └── Assets_and_Checklist row  →  Equipments (the asset, AMD number)
        ├── Certificate          →  Certificates   (first slice)
        ├── Report ("Result 1")  →  Results1       (later slice)
        └── LS_Drawdown_Result   →  LS_Drawdown    (later slice)
```

- Calibrations are performed **by deal**. The tab always works inside the active deal (`A.sel`) and lists that deal's `Assets_and_Checklist` rows.
- The **AMD number** (`Equipments.CAC_Asset_ID`, e.g. `AMD3126`) is the asset number. CAC places a label with it on the asset.
- One result per asset per deal. When the result is created, CapStone links it in the lookup field on that asset's deal row. Nobody types a result number.
- **Results 2 (`CustomModule6`) is being phased out.** No records dated after 2026-06-30. The tab never creates one and there is no deal-row lookup for it.
- Every deal row ends in one of two states: a linked result, or a `Fullfillment_Details` reason. That gives the deal a live count (`37 of 51 done`).

### Reasons from last time (v429, Brad, 2026-12-21)

The Recurring Work asset list has its own `Fulfillment_Details` (one L): what happened to the asset on the last job. It is copied to a new recurring job's `Fullfillment_Details` (two Ls) so the tech knows. A copied reason is **not** this visit's answer.

- **Which reasons are from last time:** `get_deal_assets` compares each row that has a reason and no result with the job's Recurring Work list. Same reason for the same asset → the row gets `Last_Reason`. `Added Last Job` always does. Closed jobs are not checked. This adds one Zoho read, only when there is a reason to check.
- **To do:** a row with `Last_Reason` stays in To do and shows `Last time: <reason>`, or `Added last job`. It opens like any other To do row.
- **It moves to Done when** it gets a result, the reason is changed to a different one, or the tech taps **Still not doing it**.
- **Still not doing it** needs signal. `confirm_deal_row_reason` writes `Confirmed on this job <date> by <tech>` to `Confirmed_This_Visit` (label **Confirmed This Visit**, text) on that one row and reads it back. Zoho put the field on the subform's unused `Old1` layout, not `Jobs`, so it saves and reads but does not show on the deal screen until someone adds it to the Jobs layout. It is refused if the reason changed or the asset already has a result. `Added Last Job` can't be confirmed: do the asset, or pick a real reason.
- **Picking the same reason again in Zoho** looks the same as the copied one, so the asset stays in To do until the tech confirms it in CapStone.
- **If the Recurring Work read fails,** the list still loads and the phone keeps the marks it already had.

---

## Accepted calls

| Item | Call |
|------|------|
| Shape | One **Results** tab for all result types. First slice builds Certificates only. |
| Tab order | **… · Capture · Assets · Results · IA · Inbox · …** |
| Deal | Uses the active deal. **Change deal** opens the existing deal picker (`openDealPickerModal()`, new `A.dealPickerContext="results"`). No active deal → picker opens first. |
| Find the asset | Photo of the AMD label and nameplate. AMD number is the primary match; nameplate serial is a cross-check only. Fallbacks: search, then tap the row in the list. |
| Result type | Pre-selected from the asset's last result. **Always manually overridable** — the other types stay one tap away. |
| Retired type | Last result was Results 2 → pre-select **Certificate**. |
| No past result | Nothing pre-selected. The tech must pick before starting. |
| Start from last result | Copy the setup and the points. **Never copy readings.** See Copy-forward rules. |
| Old vs new | Last visit's As Found / As Left show under each point, read-only. Drift = today's As Found error − last visit's As Left error, where error = reading − `Value`. |
| Reading order | **Pass order for every calibration:** all As Found readings first, then the adjustment, then all As Left readings. Not point by point. |
| Readings | Input and Output are two sections of one result. Either may be empty. **Add reading** / remove on both. |
| Photos | Evidence, not data. AI reads the display and pre-fills; the tech confirms or corrects. Typing a value without a photo is allowed. |
| Adjust Photo | Every reading photo gets the shared **Adjust Photo** editor (Crop and Draw, `src/photo-framing.js`) when the readings screens are built: register a source with `fpRegisterPhotoSource()` and show pictures through `fpPhotoView()`. The AI reads the whole original; the label-scan photo gets no editor. (v435) |
| Read from meter | A **Read from meter** button beside **Read from photo** on every point-entry screen, built but hidden until the ESP32 meter exists. See Read from meter. |
| Tolerance | Zoho's subform formulas are the authority. CapStone shows a preview only. |
| Tolerance basis | **Percent of span when the spec says so**, otherwise percent of reading. A zero point then gets a real tolerance. Needs a Zoho change — see Tolerance basis. |
| Specs from the asset | Unit, zero, span, accuracy, and division pre-fill from the asset record. The tech confirms them on Setup. |
| Tolerance standard choice | The tab shows the same choices as Zoho's **Tolerance Standard Used** picklist (today Manufacturer, Customer Supplied Tolerances, MPCA), read from Zoho so an option added or retired there shows up without a CapStone change. Pre-selected from the last certificate, else Manufacturer. Changeable at any time; a change re-checks every recorded point. `-None-` is not allowed: one must be chosen before readings. |
| Tolerance source | Follows **Tolerance Standard Used**. Manufacturer → asset spec. Customer Supplied Tolerances or MPCA → never the asset spec; see Tolerance source. |
| Many people, one deal | Any number of techs can work the same deal on the same day, online or offline. Each result is its own record that carries its deal, so one person's save can never undo another's. See Many people, one deal. |
| Offline | **The deal downloads to the phone automatically when it is opened**, so the whole job can be done with no signal. See Offline download. |
| Time | Results saves when each asset was started and finished. Calibration time **never adds hours** to the deal's Time / Parts; fixing a finished result does, as `Cert review`. See Start and finish times. |
| Serial number | Never used to pick a record on the tech's behalf (same rule as Assets, v409). A serial mismatch warns; it does not block. |

---

## Screens

Order is the order the tech works in. Names match the mockup.

1. **Deal asset list** — Active deal row + **Change deal**. Offline line (`Ready for offline · 51 assets · 7:42 AM`). Progress bar and counts. **Scan label or nameplate** (primary). Search. **To do** and **Done** lists. Done rows show the linked result or the not-done reason. Tapping a To do row is the same as scanning it.
2. **Scan label and pick result type** — Shows the AMD number read, "Asset is on this deal", serial cross-check, **Retake**, **Search instead**. Last result line. Result type buttons: Certificate, Result 1, LS Drawdown. **Start Certificate**.
3. **Asset and setup** — Instrument Type, Tolerance Standard Used, Standards used (up to 3, picked from the Standards list below), Site Temperature, Site Humidity. Test Gas Lot Number appears only when Instrument Type is `Gas Monitor/Sensor`.
4. **Input readings** — Accuracy / Division / Unit line with **Edit** (applies to every input row). One row per point (scales normally 5 or more weights). Works in passes, see Pass order. **Read from photo** on the active point, with a hidden **Read from meter** beside it (see Read from meter). **Add reading**.
5. **Photo check** — Opens after each photo. Shows what was read (the applied value and the reading, each editable), in/out of tolerance preview, **Retake**, **Use <value>**.
6. **Output readings** — Captured in the same step as the matching Input point (see Pass order), plus a **SCADA / Recorder** value and photo per point. Not a separate pass.
7. **Finish and save** — Readings check table, As Left Status (set from the readings, tap to change), Customer Notes with dictation, **Save draft**, **Submit certificate**.

### Screen 1 cases

- **Scanned asset is not on this deal** → warn, offer **Add to this deal** (existing `link_equipment_to_deal`), or cancel.
- **Asset already has a result on this deal** → open that result for edit. Do not create a second one.
- **Can't calibrate it** → **Not done** on the row sets `Fullfillment_Details` to one of the 6 existing reasons.

### Standards list (added 2026-12-04)

Brad: in Zoho the standard lookup shows only the IA number. CapStone's list shows what the standard is, and each tech's most-used standards come first.

- **Each row shows:** IA number (`Name`), `Internal_Asset_Name`, `Brand` + `Part_Number`, `Serial_Number`, `Calibration_Due_Date`, and Current User (`Users`). A past-due standard is marked on its row (Copy-forward rules). Tapping **Details** shows `Description` (kit contents, e.g. IA1111's two reference sensors).
- **Search** by IA number, name, brand, part number, or serial.
- **Order:**
    1. **Your most used** — the standards this tech put on Certificates (`Standard_1`–`Standard_3`, matched by `Technician`) in the last 365 days, most first.
    2. **All standards** — by everyone's use over the same 365 days, most first; never-used standards last, by IA number.
- A standard picked on this phone counts at once, before the next download.
- Each result type counts its own use: the Certificate list counts Certificates. Result 1 (`Internal_Asset_Used`) and LS Drawdown count theirs when they are built.
- Works offline: the list and the counts come with the deal download.

Zoho, 2025-12-04 to 2026-12-04 (576 Certificates), top of each list:

| List | 1st | 2nd | 3rd |
|------|-----|-----|-----|
| Greg | IA1150 Fluke 719 Pressure Gauge (54) | IA1111 Reference Temp Probe Kit (46) | IA1092 Clamp On Flow Meter Kit (28) |
| Dan (Daniel Olson) | IA1002 Fluke 726 Instrument Calibrator Pressure (57) | IA1117 Fluke Pressure Calibrator w/ Pump (24) | IA1111 Reference Temp Probe Kit (10) |
| Brad | IA1111 Reference Temp Probe Kit (30) | IA1172 Coriolis 2" Micromotion Flow Meter (20) | IA1112 Weight Set (6) |
| Everyone | IA1111 (86) | IA1150 (59) | IA1002 (57) |

### Screens 2 and 3 as built (v415, decided 2026-12-11)

Built in `src/results-setup.js`; reads the deal download only, writes nothing to Zoho.

- **Scan:** photo → `compressPhoto()` → `callAPI()` asks for the AMD number and the nameplate serial; an unsure value comes back empty. The AMD number (`CAC_Asset_ID`, else the leading `AMD####` of the row's asset name) is the only match; `3126` finds `AMD3126`. The serial warns on a mismatch and never picks. No signal or no API key → **Search instead**; a To do row works offline.
- **Not on this deal:** `AMD#### isn't on this deal` · `Adding assets comes in a later update` · **Cancel**. **Add to this deal** comes later (it writes to Zoho).
- **Done row:** keeps the placeholder, `Editing a finished result comes in a later update`. **Result 1** / **LS Drawdown** open placeholders.
- **Your most used:** `get_standards` also returns `technicianNames` (Technician user id → full name), matched to the technician set in Settings. Brad, 2026-12-11.
- **Customer Supplied Tolerances copied from the last Certificate:** the % is copied, but the basis and who gave it are still required (Zoho stores neither). Brad, 2026-12-11.
- **Accuracy basis from `Model_AI_Specs`:** OF READING / rate → Reading; OF SPAN, OF FULL SCALE, OF RANGE → Span. An absolute amount or pass/fail pre-fills nothing. Brad, 2026-12-11.
- **Picklists:** `get_results_picklists` returns `{actual, display}` for each choice, without `-None-` or unused values; the screen shows display and stores actual. `NIST` is never offered. Brad, 2026-12-11.
- **Confirm before readings:** the accuracy % or basis read from `Model_AI_Specs` (**From asset spec — confirm**), and a division taken from `Instrument_Resolution_Increment_Amount` (**From asset record — confirm**, see Specs from the asset). Unit and points from structured asset fields need no tap.
- **Manufacturer from the last Certificate** only when that Certificate also used Manufacturer (or none); a last Certificate on customer or MPCA tolerances never supplies the manufacturer figure — the asset spec does.
- **Output points with no previous Certificate:** when `PV_Zero` and `PV_Span` are set, three output points (zero, midpoint, span) paired with the three input points by `Description`.
- **Start As Found** opens screen 4 (v437; it was a placeholder).
- **Basis** reads **of reading** / **of span** on screen (v437, Brad 2026-12-12). Stored and written values stay `Reading` / `Span`.
- **In progress first (v416, Brad 2026-12-11):** To do lists rows with a draft first, most recently saved first; the rest keep their order.
- **Resume on app start (v416, Brad 2026-12-11):** if a draft was left open on an asset, CapStone opens the Results tab on it (same screen) once the Capture and Asset draft prompts are done; a restored Capture or Asset draft, a tab already opened, or another selected deal wins. After **Back to list** nothing reopens. `__active` keeps the deal's name so this works when the deal is not in the cached deal list.
- **Division** is in the **Tolerance** card with the % and basis, not in Specs (v438, Brad 2026-12-29).

### Screen 4 as built (v437, 2026-12-29)

`src/results-readings.js`: the As Found pass, the Photo check and the output readings at the same point. Saves to the phone only; nothing in it writes to Zoho or WorkDrive.

- **Points:** every input and output row gets a point id (`pid`) that never changes, so a repeated or renamed `Description` never mixes up readings or photos. An output pairs with the input of the same name (`Zero` = `0`, `10.0` = `10`). When both sections have the same number of rows, leftovers pair by position, because techs name the two a little differently (12.09 and 12.066, `6 f/s` and `mA`). Different counts are never forced together: an ultrasonic with one input and a 4 mA and a 20 mA output shows three points. Empty rows are not points.
- **Applied** is `setup.inputs[].value`, the same number Setup shows.
- **Preview:** the rule in Tolerance and status. No % means no verdict, as in Zoho. Never stored, so any setup change re-checks every point.
- **Division reminder:** `Division is normally 0 with a % tolerance` with **Set Division to 0**. Not for `Scale / Balance`, and not when the Division came from a calibration requirement's required resolution. Never automatic, never blocks.
- **Last visit** matches by `Description`, in order when a name repeats. Drift is for the input reading only.
- **Photo check:** the photo goes to the phone, then the draft saves, then the AI reads it. Nothing is in the point until **Use**. A box left blank keeps what the point already has. No signal, no API key or an unreadable photo: the photo is kept and the tech types the values.
- **Photo ids** in the `photos` store: `res:<deal>:<asset>:<point>:asfound`, one per point per pass, so a retake replaces it. A photo not used yet waits in `res:<deal>:<asset>:pending`, one slot per asset. `fpIdbDeletePhotos()` ignores `res:` ids unless called with `{results:true}`, which only discarding a draft does. Removing a point keeps the bytes until then.
- **Adjust photo** uses the shared editor (source `results`).
- **Draft format 2:** `readings`, `activePoint`, `photoCheck`, and `pid` / `occ` on the rows. A format 1 draft opens with every value kept.
- **+/−** beside each number box changes the sign, because some phone number pads have no minus key.
- **As Found done** opens a placeholder with the count of points read. The adjustment and As Left come next.

### Add new asset as built (v440, 2026-12-30)

`src/results-add.js`. For jobs where most of the assets are new to CAC and alike.

- **Add new asset** on screen 1 lists the customer's assets (new read-only proxy action `get_account_equipment`, build 303) and can search every customer. Pick one like it; the tech changes serial, name / designator, model, building and customer's number. A first-of-its-kind asset is still entered on the Assets tab.
- **Not copied:** serial numbers, AMD number, customer's number, GPS, install date, description, nameplate notes, calibration / K factor, and the input / output rows. `Model_AI_Specs` copies only when the model is the same. The deal's customer owns the new asset.
- **Writes** with the Assets tab's own actions: `create_equipment`, `link_equipment_to_deal`, then `activate_equipment_category_layout` (both passes) behind the screen, one asset at a time.
- **Never twice:** a serial already used by this customer asks first (it never blocks). No answer from Zoho says so, and trying again asks first. A failed deal link waits in Pending Sync (`deal_asset_link`).
- **Setup copies too.** `like:<deal>` in the `results_cache` store remembers what each new asset was copied from. Its Certificate setup starts from the nearest like unit with a setup on this phone, else from the certificate the first was copied from. Readings, site temperature and humidity, and test gas lot never copy, and the other unit's readings never show as its last visit.
- **Assets added elsewhere** (Assets tab, another phone) now arrive with their unit, range and last result, not only their name (`resultsFetchNewAssets`).
- A point with no `Description` is named by its setup value (`start`).

### Standard required to submit (decided 2026-12-04)

- **Submit needs at least 1 standard** (Brad). Save draft does not.
- **Gas Monitor/Sensor:** a Test Gas Lot Number counts instead of a standard (Brad). All 109 gas Certificates in the last 365 days have no standard, only the lot number.
- Last 365 days, other types with no standard: 19 of 467 (Flow 6, Pressure 7, General 5, Scale / Balance 1). These would now be blocked until a standard is picked.

---

## Zoho fields written (Certificates)

Exact API names. Picklists are written by `actual_value`, which is **not always what the screen shows** — two fields below store a different string than they display.

### `Certificates` record

| API name | Label | Source |
|----------|-------|--------|
| `Asset` | Asset | lookup → `Equipments` id of the scanned asset |
| `Deal` (new) | Deal | lookup → `Deals`, the active deal. **New field — see Many people, one deal.** Written in the same save that creates the result. |
| `Account` | Account | lookup → the deal's account id |
| `Date_Performed` | Date Calibration Performed | today |
| `Technician` | Technician | **Zoho user** lookup, matched from the tech's name. See Open items, item 4. |
| `Work_Started` `Work_Finished` (new, not in Zoho yet) | Work Started / Work Finished | date and time. **New fields: see Start and finish times.** Not sent until they exist. |
| `Instrument_Type` | Instrument Type | `Flow` · `Gas Monitor/Sensor` · `General` · `Pressure` · `Scale / Balance` · `Temperature` |
| `Tolerance_Standard_Used` | Tolerance Standard Used | `Manufacturer` · `Customer Supplied Tolerances` · `MPCA` (`NIST` is marked unused in Zoho — do not offer it) |
| `Standard_1` `Standard_2` `Standard_3` | Standard 1–3 | lookups → `Internal_Assets` |
| `Site_Temperature` `Site_Humidity` | Site Temperature / Humidity | double. **Temperature is °F in Zoho:** a value from the meter arrives in °C and is converted before writing, to one decimal (21.4 °C → 70.5 °F). Humidity is %. |
| `Frequency` | Frequency | text, copied from the asset's `Frequency` |
| `Test_Gas_Lot_Number` | Test Gas Lot Number | text, gas only |
| `As_Left_Status` | As Left Status | Send `Pass` (shows as WITHIN NOMINAL TOLERANCE) · `Fail` (shows as NOT WITHIN NOMINAL TOLERANCE) · `ADJUSTED WITHIN NOMINAL TOLERANCE` |
| `Customer_Notes` | Customer Notes | textarea |
| `Cert_Status` | Cert Status | `Draft` on save draft, `Submitted` on submit |
| `Report_Sent` | Report Sent | `No` on create |
| `Input` | Input | subform rows, below |
| `Output` | Output | subform rows, below |

**Never written by CapStone:** `Certificate_Number` (autonumber), `Calibration_Due_Date_21` and `Diference` (formulas), `WorkDrive_Report_Delivered`, and `Cert_Status` values `Needs Revision` (shows as Manager Review) / `Approved` (office steps).

### `Input` subform row

| API name | Label | Notes |
|----------|-------|-------|
| `Value` | Nominal | double — **the actual applied value**, not the point's name. See Applied value. |
| `As_Found` | As Found | double |
| `As_Left` | As Left | double |
| `Accuracy1` | % Accuracy | double, same on every row |
| `Division` | Division | double, same on every row |
| `Input_Notes` | Unit | text — **the label is Unit, the API name is not** |
| `Description` | Description | text, the point's name (`Zero`, `10.0`). Stays the name when `Value` changes. |

Formula, read-only: `Min` (Tolerance −), `Max` (Tolerance +), `Formula_3` (As Found In Tol), `As_Left_In_Tol`, `As_Found_Deviation`, `As_Left_Deviation`, `Difference`.

### `Output` subform row

| API name | Label | Notes |
|----------|-------|-------|
| `Applied` | Nominal | double — **`Applied` here, `Value` on Input** |
| `As_Found` | As Found | double |
| `As_Left` | As Left | double |
| `SCADA_Recorder` | SCADA / Recorder | double, optional |
| `Output_Notes` | Unit | text |
| `Description` | Description | text |

Output has no tolerance formulas in Zoho.

### Applied value

The Input row's `Value` holds the value actually applied at the point, and `Description` keeps the point's name. Techs already do this by hand: on CERT1765 the 155 point has `Value` 155.3.

- **Where it comes from:** the standard's display, read by Read from photo, or the meter's reading (Certificate field mapping in the interface doc). The tech can type it.
- **Copy-forward** still copies `Value` from the last certificate as the starting value. The applied value read in the As Found pass replaces it.
- **As Left pass applying a different value** (e.g. a bath drifting from 155.3 to 155.1). Decided (Brad, 2026-12-02): `Value` keeps the As Found applied value, and CapStone corrects the As Left reading by the shift instead, for Read from photo and Read from meter alike. A shift bigger than the point's tolerance is not corrected; the tech re-applies and reads again. Each corrected point adds one line to Customer Notes, and the point shows the reading and the corrected value side by side. The exact rule is **As Left correction** in the interface doc's Certificate field mapping section.

### Deal row (`Deals.Assets_and_Checklist`)

| API name | Label | Written when |
|----------|-------|--------------|
| `Certificate` | Certificate | lookup → the new `Certificates` id, right after create |
| `Fullfillment_Details` | Fullfillment Details | tech marks the asset Not done |

Later slices use `Report` (label **Result 1**, → `Results1`) and `LS_Drawdown_Result` (→ `LS_Drawdown`).

---

## Copy-forward rules

When the asset has a previous Certificate, the new one starts from it.

| Group | Fields | Rule |
|-------|--------|------|
| Copy | `Instrument_Type`, `Tolerance_Standard_Used`; every Input row's `Value`, `Description`, `Input_Notes`, `Accuracy1`, `Division`; every Output row's `Applied`, `Description`, `Output_Notes` | Copied as-is. Editable. An Input row's `Value` is only a starting value: this visit's applied value replaces it (Applied value). |
| Pre-fill and re-check | `Standard_1`–`Standard_3` | Pre-filled. Each is re-read from `Internal_Assets`; a standard past its calibration due date shows a warning. |
| Blank | `As_Found`, `As_Left`, `SCADA_Recorder`, `Customer_Notes`, `Site_Temperature`, `Site_Humidity`, `Test_Gas_Lot_Number`, `As_Left_Status` | Always start empty. |
| Reset | `Date_Performed` = today, `Technician` = current tech, `Cert_Status` = `Draft`, `Report_Sent` = `No` | Never inherited. |

**No previous Certificate:** start with 3 input points from the asset record — `Equipments.Empty_Distance` (zero), the midpoint, `Equipments.Span_Distance` (span) — and no output points. The tech adds or removes from there.

The previous result's readings are kept in memory for the Last visit lines and drift. They are never written to the new record.

---

## Pass order

This is how CAC calibrates everything: As Found on every point, calibrate, then reapply every point for As Left.

1. **As Found pass.** The tab walks the points in order. Input and output are read **at the same time**: each step shows one applied point and captures its Input reading, its Output reading (e.g. 4-20 mA), and SCADA / Recorder when used, then moves to the next point. One photo may cover both displays; the Photo check screen then confirms both values.
2. **Adjustment step.** One screen with two buttons: **Save As-Found Perform As-Left** and **No adjustment — copy all As Found to As Left**.
3. **As Left pass.** The same points in the same order. Each shows its As Found and last visit's values beside the entry. The applied value is read again; a shift is handled as in Applied value.

- Input row N and Output row N are the same applied point and share a `Description`. Adding a point adds the pair; either half may be left empty when the instrument has no output (a gauge) or no input reading.
- Applies to every instrument type: temperature, pressure, scales, flow meters, and the rest.
- A point can be reopened and corrected in either pass.
- Adding a point during the As Left pass asks for its As Found too.
- The mockup's screens 4 and 6 show As Found and As Left side by side on one point; build the pass order above instead. The per-row **No adjustment** button is replaced by the one in the adjustment step.
- Photos: one per point per pass (5 weights = 10 photos). For a scale the weight is the nominal, so the photo only needs the scale's display.

## Specs from the asset

Used when there is no previous Certificate, and to check a copied setup against the asset.

| Result field | Asset source (`Equipments`) |
|--------------|-----------------------------|
| `Input_Notes` (Unit) | `Engineering_Units` |
| Zero and span points | `Empty_Distance`, `Span_Distance` |
| Output points | `PV_Zero`, `PV_Span` when set |
| `Accuracy1` and the basis | read from the `ACCURACY:` line of `Model_AI_Specs` (e.g. `+/-0.075% OF SPAN`) |
| `Division` | `Instrument_Resolution_Increment_Amount` (label **Division Size (d) / Readability**) |

- `Model_AI_Specs` is AI-written free text. A value read from it is shown as **From asset spec — confirm** and is never saved without the tech's confirmation.
- Recommended Zoho change: add **Accuracy %** and **Accuracy Basis** (`Span` / `Reading`) fields to `Equipments` (division already exists). Once confirmed on a visit, CapStone writes them back so the next visit does not read free text.
- `Instrument_Resolution_Increment_Amount` is the asset's division. On AMD3126 it holds `3`, while CERT1709 used a Division of `0`, so asset values may not be clean. Show it for confirmation; never apply it silently. **v439 (2026-12-29):** the field often holds a count of digits. Of the last 200 assets with a value, 143 hold a whole number from 1 to 8, such as 3 on pH meters. A whole number of 1 or more is shown but never filled in, and has a **Use** button for a scale that really reads in whole units.

## Tolerance source

`Tolerance_Standard_Used` decides where `Accuracy1` comes from. 2026 to date: 498 Manufacturer, 7 Customer Supplied Tolerances, 3 MPCA.

| Tolerance Standard Used | Where the tolerance comes from |
|-------------------------|--------------------------------|
| `Manufacturer` | Last certificate, else the asset spec (Specs from the asset). |
| `Customer Supplied Tolerances` | Last certificate **only if it also used customer tolerances**, else the tech enters it. The asset spec is never used. |
| `MPCA` | Last certificate if it also used MPCA, else the tech enters it. The asset spec is never used. |

When the tech picks Customer Supplied Tolerances:

- **Required before readings:** the customer's tolerance %, its basis (`Span` / `Reading`), and who gave it (name or document).
- **Manufacturer shown beside it** for reference, e.g. `Customer 5% · Manufacturer 1%`.
- **Customer Notes pre-filled** with one line the tech can edit, e.g. `Customer tolerance 5% of reading (manufacturer 1%), per <who gave it>`. This matches how CERT1705 (Austin Energy) recorded it by hand.
- **Switching standard mid-job** re-checks every point against the new tolerance before the adjustment step.

## Calibration requirements (v424, Brad 2026-12-19)

A customer's required tolerance is set once and reused, instead of living only on the last certificate. **Set it once per customer, override per asset when one instrument is different.**

Setup picks the first one it finds:

1. **This asset's requirement** — the `Cal_` fields on its `Equipments` record.
2. **The customer's default for this Instrument Type** — a `Cal_Requirements` subform row on the asset's Account whose Instrument Type matches.
3. **The customer's default for every instrument** — a subform row with Instrument Type blank.
4. **None** — the rules above (last certificate, else the asset spec).

When a requirement is found it sets Tolerance Standard Used, the tolerance %, the basis, and who gave it (tag: `From City's default · per Plant Spec 4.2, 3/2026`). A required resolution fills the Division. A last certificate that used something different is shown in red; it never blocks. The tech can still change everything.

**Save for this asset** appears when a non-Manufacturer tolerance with a % and a basis is on screen and differs from the asset's own requirement. It writes the `Cal_` fields to the asset in Zoho (needs a signal; nothing is queued) and to the phone's copy. This is the one Zoho write on screens 2–3; it lives in `src/app.js` (`resultsSaveAssetRequirement`), not in `src/results-setup.js`.

Zoho fields (added by Brad). Until they exist, the download simply gets none and the setup behaves as before.

| Module | Field label → API name | Type |
|---|---|---|
| Equipments | Cal Tolerance Standard → `Cal_Tolerance_Standard` | picklist, same choices as Certificates' Tolerance Standard Used |
| Equipments | Cal Tolerance Percent → `Cal_Tolerance_Percent` | decimal |
| Equipments | Cal Tolerance Basis → `Cal_Tolerance_Basis` | picklist: Span, Reading |
| Equipments | Cal Required Resolution → `Cal_Required_Resolution` | decimal |
| Equipments | Cal Requirement Source → `Cal_Requirement_Source` | single line (who gave it / document) |
| Equipments | Cal Requirement Date → `Cal_Requirement_Date` | date |
| Accounts | subform Cal Requirements → `Cal_Requirements`, columns `Instrument_Type` (picklist, same as Certificates), `Tolerance_Standard`, `Tolerance_Percent`, `Tolerance_Basis`, `Required_Resolution`, `Requirement_Source`, `Requirement_Date` | subform |
| Certificates | Tolerance Basis → `Tolerance_Basis`; Tolerance Source → `Tolerance_Source` | picklist Span/Reading; single line. Written by Submit (later slice) so the certificate prints the basis and who gave it. |

## Tolerance basis

- Today Zoho's `Min` / `Max` behave as percent of the row's nominal: on CERT1709 the 10.0 row is ±0.0075 and the zero row is ±0. The asset's spec is 0.075% **of span**, which is ±0.03 in H2O at every point on a 40 in H2O span.
- Accepted: when the basis is Span, tolerance = `span × Accuracy1 ÷ 100` at every point, where span = `Span_Distance − Empty_Distance`.
- This needs a Zoho change before it can be saved correctly: a basis picklist and a span value on the Certificate (or on each Input row), and new `Min` / `Max` / in-tolerance formula expressions. **Decided (Brad, 2026-11-16): existing certificates are not recalculated until the new rule is proven to work.** So the existing `Min` / `Max` / `Formula_3` / `As_Left_In_Tol` formulas stay untouched, and percent of span goes in **new** formula columns beside them. Switching old records over is a later, separate decision.
- Until that change is made, CapStone must not show a percent-of-span verdict that Zoho will contradict.

## Tolerance and status

- **Preview only.** CapStone shows in/out of tolerance at the instrument, but the saved verdict is Zoho's (`Formula_3`, `As_Left_In_Tol`). After save, CapStone re-reads the record and shows Zoho's values on the Finish screen. If the preview and Zoho disagree on any row, say so.
- **Preview formula = Zoho's (Brad, 2026-12-11):** tolerance = the larger of `|Value| × Accuracy1 ÷ 100` and `Division` (empty = 0); in tolerance when `Value − tolerance ≤ reading ≤ Value + tolerance`, limits included. Compared with all 763 rows Zoho had graded on certificates made since 2026-09-10: none different (2026-12-29). A row with no % has no verdict in Zoho.
- **As Left Status** default, from Input rows: any As Left out of tolerance → `Fail`; else any row where As Left differs from As Found → `ADJUSTED WITHIN NOMINAL TOLERANCE`; else `Pass`. The screen shows the display labels. The tech can override; an override that contradicts the rows asks for confirmation.
- **Submit is blocked** while any started row is missing As Found or As Left, while no row exists in either section, or while no standard is chosen (`Gas Monitor/Sensor`: a Test Gas Lot Number counts instead). See Standard required to submit.

---

## Photos

- Flow: take photo → compress with `compressPhoto()` → read with `callAPI()` (same path as asset extraction) → Photo check screen → tech confirms.
- Prompt asks for the standard's display and the instrument's display as two numbers. The standard's display fills the Input row's `Value` (Applied value); the instrument's display fills As Found or As Left for the pass. A value the AI is unsure of is left empty, never guessed.
- Photos upload to the deal's WorkDrive folder (`resolveDealFolder()` + `workdrive_upload`). The subforms have no photo field.
- Stable filenames, so a retake replaces rather than duplicates. Photos upload after the result is created, so the certificate number is known:

```text
<AMD>_<Certificate_Number>_<In|Out>_<Description>_<AsFound|AsLeft|SCADA>.jpg
AMD3126_CERT1741_In_10.0_AsFound.jpg
```

- On submit, one note on the Certificate lists the WorkDrive folder link and the photo count.
- Photo bytes follow the Local storage rules: IndexedDB, never dropped until WorkDrive has them.

---

## Read from meter (hidden until the ESP32 meter exists)

Decided (Brad, 2026-12-02). The message format, field mapping, and the rules for both sides live only in **ESP32 Meter ↔ CapStone Interface** (https://claude.ai/artifact/HFMhmNFfXULZNJURzbLH5K). Do not copy them into this file or into code comments; change that doc first.

- Every point-entry screen (As Found pass, As Left pass, and reopening a point to correct it) has a **Read from meter** button beside **Read from photo** in the active point's card.
- It is built with the point screens but not rendered unless `resultsMeterAvailable()` is true: `RESULTS_FLAGS.meterRead === true` **and** `navigator.bluetooth` exists. The flag stays `false` until the meter exists.
- While off, it takes no space, is not in the tab order, and does not change field auto-advance.
- Web Bluetooth works in Chrome on Android only, so an iPhone never shows the button, even after the flag is turned on.
- One tap per point per pass. A meter reading fills the same fields Read from photo fills, including the applied value in `Value`. Which meter value goes to which Zoho field is in the interface doc's **Certificate field mapping** section. Photos stay optional as evidence.
- Built later, with the meter:
    - the Bluetooth connection
    - `session_start`, `read_request`, `reading`, `session_end`, `resend_request`, and `resend_done`
    - Site Temperature (°C converted to °F) and Site Humidity from the meter
    - the meter as a Standard
    - the duplicate check on `reading_id`
    - the Submit block until `session_end` arrives, and while any interlock is false

### Zoho changes for the meter slice

- Add a `reading_id` text field to the `Input` and `Output` subforms on `Certificates`, for the interface doc's No duplicates rule. Not needed for the first slice.

---

## Proxy (`netlify/functions/zoho-proxy.js`)

New actions. COQL is not used (separate OAuth scope).

| Action | Does |
|--------|------|
| `get_deal_assets` | GET `Deals/{id}?fields=Assets_and_Checklist`. Returns rows with `Assets`, `Certificate`, `Report`, `LS_Drawdown_Result`, `Fullfillment_Details`. |
| `get_equipment_batch` | Up to 100 `Equipments` ids per call (GET `Equipments?ids=`), with the fields listed under Offline download. |
| `get_last_results` | Up to 10 `Equipments` ids per call. For each: newest record in `Certificates` (`Asset`), `Results1`, `LS_Drawdown`, `CustomModule6` (all three use `Asset_Main_Details_Lookup`) by `Date_Performed`. Returns module, id, date, and the full Certificate with `Input` and `Output` rows when that is the newest. One asset's failure is returned for that asset and does not fail the batch. |
| `get_standards` | GET `Internal_Assets` with `Name`, `Internal_Asset_Name`, `Brand`, `Part_Number`, `Serial_Number`, `Description`, `Users`, `Use_Status`, `Calibration_Due_Date`. Also returns use counts for the Standards list: GET `Certificates` with `Standard_1`, `Standard_2`, `Standard_3`, `Technician`, `Date_Performed`, newest first in pages of 200, stopping at 365 days (about 3 pages today); returns, per standard id, the total and a count per Technician user id, plus `technicianNames` (user id → full name, proxy build 299). |
| `confirm_deal_row_reason` | Records that a reason carried over from the last visit is still true: `Confirmed_This_Visit` on one row, read back (proxy build 301). See Reasons from last time. |
| `get_results_picklists` | Choices for `Tolerance_Standard_Used`, `Instrument_Type`, and the deal row's `Fullfillment_Details`, from Zoho field metadata, each as `{actual, display}` (proxy build 299; `-None-` and unused values left out). |
| `create_certificate` | POST `Certificates` with `Input` and `Output` rows. |
| `update_certificate` | PUT changed fields and rows. Existing subform rows are sent with their row `id`. |
| `get_certificate` | GET one record, including formula fields. |
| `set_deal_row_result` | Sets one lookup (`Certificate`) or `Fullfillment_Details` on **one** deal row: re-read, change one row, write, read back, retry (Many people, one deal, rule 3). |
| `repair_deal_links` | Lists results whose `Deal` is this deal and fixes missing or wrong row links (rule 4). Runs on deal open and refresh. |
| `find_result_for_asset` | Before create: returns an existing result for this asset on this deal, if any (rule 5). |

The Offline download is the five read actions above, called in order from the phone in small batches. There is no single pack action, so no request runs near Netlify's function time limit.

Reused: `search_equipment_assets` (AMD lookup), `link_equipment_to_deal`, `workdrive_get_or_create_folder`, `workdrive_upload`, `save_note`.

---

## Save sequence

0. `find_result_for_asset` — if one exists, open it or ask (Many people, one deal, rule 5).
1. `create_certificate` (with `Deal`) on the first background sync (or `update_certificate` when a Zoho id is already stored). Store the returned id in the draft at once. Submit is an update that sets `Cert_Status` = `Submitted`.
2. `set_deal_row_result` with that id, verified by read-back.
3. Upload photos.
4. Write the WorkDrive note.
5. `get_certificate` and show Zoho's tolerance results.

Each step that fails queues its own Pending Sync item (`certificate_save`, `deal_row_link`, `certificate_photo`). A retry of step 1 with a stored id is an update, never a second create.

---

## Saving — weak signal must never cost a reading

The phone is the first copy. Zoho is the second. Nothing waits on the network.

- **Autosave to the phone on every change.** Each confirmed value, photo, picklist choice, and added or removed point is written to the draft at once — no debounce on confirmed readings. Photo bytes go to IndexedDB.
- **Background sync to Zoho.** After the first confirmed reading, CapStone creates the Certificate in Zoho as `Cert_Status` = `Draft` and stores the id. After that it sends changes when the tech finishes a point and when leaving a screen, as updates to that same record. A failed sync is silent apart from the status line, and retries on its own when signal returns.
- **Manual save.** A **Save now** button sits beside the status line on screens 3 to 7. It saves to the phone, then tries Zoho, and reports which of the two happened. **Save draft** on Finish does the same.
- **Status line, always visible** on screens 3 to 7. One of: `Saved on this phone · 2:41 PM`, `Synced to Zoho · 2:41 PM`, `Offline — 4 changes waiting`, `Sync failed — tap to retry`.
- **Works with no signal at all** once the deal is downloaded — see Offline download.
- **Never start over.** Leaving the tab, closing the app, a reload, or a dead battery reopens the same asset at the same point. Screen 1 marks the row **In progress**.
- **Submit with no signal** is allowed. The result is marked `Ready to submit`, shows in Pending Sync, and goes up when signal returns. The deal row link follows it.
- **Two phones.** If the Zoho record changed since this phone last synced, CapStone does not overwrite it. It shows both versions and asks which to keep.
- A draft is cleared only after Zoho confirms the submit and every photo is in WorkDrive.

Storage:

- Drafts live in **IndexedDB**, store **`results_drafts`** in the `capstone_photos` database (v3; the upgrade only adds the store and never touches `photos` or `results_cache`), key `draft:<dealId>:<assetId>`, several drafts at once. Never localStorage: on 2026-12-11 Brad's phone had localStorage nearly full, and a draft can be the only copy of a tech's work. `__active` remembers the deal, asset and screen to reopen; `__standard_picks` counts standards picked on this phone. `buildResultsDraft`, `saveResultsDraftNow`, `scheduleResultsDraftSave`, `resultsDraftHasWork` are wired into `go()`, visibility, and pagehide. A failed draft write shows an error and keeps what is on screen; nothing else is trimmed to make room. A draft is discarded only by the tech, with a confirm.
- The download is cached in **IndexedDB** (store `results_cache`, v412), never localStorage, which belongs to History and drafts: `deal_assets:<dealId>` the deal asset list; `assets:<dealId>` each asset's record; `last:<dealId>` each asset's last result; `standards` the reference standards; `picklists` the picklist choices. Each holds the time it was downloaded and only the fields these screens use. A failed stage or a failed save shows **Download failed** and keeps the previous copy.
- Local storage rules apply: nothing is trimmed before a write actually fails, and reading values are the last thing given up.

## Many people, one deal

### Why links go missing today

- Each tech links results by hand, in Zoho, at different times (one at a time right away, in a batch the next morning, or at the end of the day).
- Zoho saves a deal's asset table as one piece. A phone or browser holding an older copy of the table can write old, blank values back over a link someone else just made. A save that fails while the phone is offline can also be lost without anyone noticing.
- Audit, 2026-11-23 (all Certificates and Result 1 records since 2026-09-01, 439 records): 17 results whose asset is on the deal but never got linked; 2 assets with duplicate certificates made by two different people for the same day (AMD2949, AMD2945); 1 pair of links swapped between two rows (CERT1625 / CERT1626); 4 results whose asset is on no deal. The cause of the missing links could not be confirmed from Zoho's history.

### The rules

1. **The result carries its deal.** Add a `Deal` lookup to `Certificates`, `Results1`, and `LS_Drawdown`. CapStone fills it in the same save that creates the result, so the result↔deal connection can't be lost by anyone else's save. The deal row's lookup becomes a copy of it.
2. **Results never touch the deal record.** Creating or editing a result writes only the result. Two techs saving results at the same moment never collide.
3. **Deal row link: write one row, then check.** CapStone re-reads the deal's asset table immediately before writing, changes only that one row, writes, then reads it back. If the link isn't there (someone else's save landed in between), it waits a few seconds and does it again, up to 5 times, then queues it in Pending Sync.
4. **Repair on every open.** Whenever a phone with signal opens or refreshes the deal, CapStone finds every result whose `Deal` is this deal and puts back any row link that is missing or wrong. A link lost to any cause — a stale save, a manual edit in Zoho, a failed upload — is fixed by the next phone that opens the deal.
5. **One result per asset per deal.** Before creating a result, CapStone checks the deal (live when online, the downloaded copy when offline) for an existing result on that asset and opens it instead of making a second one.

### Several techs offline in the same building

1. **Before going in,** each phone downloads the deal (Offline download).
2. **While working,** each phone saves every reading to itself. Nothing is sent and nothing waits.
3. **Starting an asset** marks it `In progress — Greg` on the deal when there is signal, so other phones see it on their next refresh. Offline, the mark waits on the phone.
4. **When signal returns,** each phone uploads on its own, in any order: create the result (with its `Deal`), link the deal row (rule 3), upload photos. The order between phones doesn't matter, because each result is a separate record.
5. **Same asset done twice offline:** the second phone to sync finds the first result before creating its own and asks: `AMD2949 already has CERT1741 by Greg at 10:42 — Keep Greg's · Keep mine · Keep both for office review`. Nothing is deleted without a person choosing.
6. **Everyone's view:** after syncing, screen 1 on every phone shows the same To do and Done, including the other techs' results.

### What the tech sees on each asset row

`Saved on this phone` → `Uploaded` → `Linked to deal`. An asset is Done only at `Linked to deal`. Screen 1 shows a count of anything not yet linked.

### Zoho change needed

A lookup field **Deal** (→ Deals), API name `Deal` in all three modules. Done 2026-11-23:

- Certificates: added, on the Standard layout. Related list on the deal page: "Certificates".
- Results1: added, on the Standard layout. Related list: "Results 1".
- LS_Drawdown: already had a `Deal` lookup (created 2022-05-02, filled on 16 records from 2022–2023) that had been taken off the layout. Reused, not duplicated. Related list: "LS Drawdown Results". Brad puts it back on the layout before the build tests LS Drawdown saves.

Backfill is optional: the repair step only acts on results that have a `Deal`.

## Start and finish times (decided 2026-12-27, Brad; not built)

Brad wants actual time compared with planned time on every meeting. Two parts, two jobs:

| | Phone location tracker (separate, being tested) | Results |
|---|---|---|
| Knows | when the tech arrived, left, and was away | which deal, which asset, who, and when |
| Doesn't know | what he was working on | drive time, setup, talking with the customer |

### The rule

- **The tracker sets the total hours** in the deal's Time / Parts (`Time_Tracker`), with the Start / Pause button as the backup.
- **Every job is tracked, calibrations included** (Brad, 2026-12-28). This replaces the 2026-12-06 rule that calibration deals get no Time / Parts rows. Calibrations are still priced per meter, so their working time goes in at `Unit_Price` 0 (see Send to Zoho). Hourly jobs go in at the Labor On-site price.
- **Compared with two plans:** each day's actual time against that meeting's planned length, and the deal's total against its `Duration`.
- **Several sites on one job:** the main site and every deal asset with its own `Location_Coordinates` count as the job. Driving between them counts (Brad, 2026-12-28); a stop of 10 minutes or more on the way is asked about.
- **Doing the calibration never adds hours from Results.** The same time would be counted twice, and Time / Parts is used for billing. Results only shows where those hours went.
- **One exception: Cert review.** Fixing a finished result is counted. See Cert review time.
- Install and troubleshooting jobs may have no results. They use only the tracker or the button.

### What Results saves

- **Work Started:** when the tech taps **Start Certificate** (or Start for the other result types), saved on the phone at that moment. The draft's `created` (v415) is not this: it is set when the asset is opened, so the build needs its own saved time.
- **Work Finished:** when the tech taps **Submit certificate**, even with no signal. Not the upload time, which can be hours later.
- Both are saved to the phone first, then sent in the same save as the result. They are sent as a time with its offset, so they read right in Zoho.
- Set once. A retry, a later correction, or an office edit never changes either one. Correction time is kept separately (Cert review time).
- A draft that is discarded sends nothing. Starting the asset again sets a new start.
- **Save draft** does not set Work Finished.
- Internal only: neither one goes on a certificate, a report, or any customer copy.

### Time per asset (proposed 2026-12-28; asked for by Brad)

The phone can't tell which meter a tech is standing at, so the split comes from Results.

- **It starts at `Start Certificate`** (screen 2; the same button for Result 1 and LS Drawdown), not when the asset is opened (Brad, 2026-12-28). Opening, scanning or looking at an asset never starts, stops or moves any time.
- **The tap on the phone is what counts,** not when the certificate reaches Zoho. That can be much later: Zoho gets it after the first confirmed reading, or once there is signal.
- **One asset at a time per tech.** Starting a second result moves the time to it. **Submit** stops it.
- **Going back to a result in progress** moves the time back at the first change made in it (a reading, a photo, a setup choice). Only looking at it does nothing.
- **Lunch and other time away come out,** using the tracker.
- **Whatever is left is `Not on an asset`:** setup, talking with the customer, driving between sites. Assets, waiting on the customer, and that line always equal the job's total, so nothing is counted twice.
- **Two techs on one asset:** both techs' minutes are added.
- **Stored in one new number field, Actual Minutes, on the deal's asset row** (`Assets_and_Checklist`), beside the result link. One field there covers certificates, Result 1, drawdowns, and jobs with no result. It is written with the row link, under the same one-row-then-check rule. Not made; needs Brad's approval.
- **Planned is 45 minutes per asset today.** Once there is enough history, the report shows the real average by type of instrument, and Brad can plan with those.
- **Until this is built:** job total ÷ number of assets gives an average per asset, and jobs with remote sites already show time at each site.

### Waiting on the customer (Brad, 2026-12-29; built on the time log page, not in CapStone yet)

The process isn't running, the meter isn't up to temperature, the operator isn't there. Brad wants this time shown separately, because it may be billed.

**Where each part lives once the two are joined.** Techs open one app, CapStone.

| Part | Where |
|---|---|
| Arrive, leave, drive | OwnTracks on the phone. A web app can't follow location while it is closed or in a pocket. |
| Waiting on customer | CapStone, on the Results tab |
| Time per asset | CapStone, **Start Certificate** to **Submit** |
| Lunch and gap questions | CapStone, plus the Cliq reminder |
| Everyone's day, with the map | The time log page (`netlify/functions/time-tracker.js`), for Brad and Garrett |

**Leave room for it now.** Screens 1 and 3 to 7 keep a one-line spot at the top, above the status line, for **Waiting on customer**. Don't put anything else there. While a wait runs, the spot shows since when, the reason, and **Ready to work**.

**Rules**

- Same reasons as the time log page: Process not running, Not up to temperature, Operator not available, Lockout or permit, No access to the meter, Other.
- An optional note, up to 500 characters: who he spoke with, what wasn't ready.
- One wait at a time per tech. A new reason ends the one before it. It can be added, fixed or removed afterward.
- With an asset in progress, the wait belongs to that asset. With none, it belongs to the job.
- **Waiting is not asset time.** It pauses the asset's time, which goes on when the tech taps **Ready to work**. The job's total becomes: assets + waiting + `Not on an asset`.
- Entering a reading while a wait is running asks `Still waiting?`. It never blocks the reading.
- Never stopped: it ends when he leaves the job.
- Saved on the phone first and sent later, so it works with no signal. The time is the tap, not the upload.
- Internal only: never on a certificate, a report or a customer copy.

**One record, not two.** CapStone sends waits to the time log's store and reads them from there, so both show the same thing. The function already has the start, stop, fix and remove steps; it needs an asset id, the phone's own times, and a way to ignore a wait sent twice.

**Needed first: each tech signs in as himself.** The time log has one user, Brad. A name picked from a list in CapStone isn't enough for hours that may be billed.

**Billing:** the first **15 minutes** of waiting are included (Brad, 2026-12-29), counted per job per day. When he arrives early, what is past the 15 minutes counts from the scheduled time, while the full wait is still kept (2026-12-29). Still proposed: hourly jobs bill waiting at the normal rate on its own line, and per-meter calibrations bill what is past the 15 minutes once the quote terms say so. Nothing is billed by itself.

**Order:** finish testing the tracker alone, and finish the Results screens as planned. Join them after both work.

### Send to Zoho (2026-12-29; built on the time log page, moves into CapStone with waiting)

After he leaves a job, he taps **Review and send to Zoho**, fixes any line, and taps **Send to Zoho**. Nothing is written before that tap.

- **All labor passes through to the invoice for now** (Brad, 2026-12-29). `Billable` stays unused and off the layout. This replaces the `Billable` rules below.
- **Prices:** hourly jobs at the Labor On-site price in Zoho. Working time on calibrations (`Workorder_Item_Type` starting with `Calib`) at $0 (Brad). Warranty all at $0. Waiting: $0 before the scheduled time and for the first 15 minutes after it, then the hourly price, on calibrations too. Every line's charge can be changed before sending.
- **Each line:** `Technician`, `Start`, `Stop`, `Description`, `Products` = Labor On-site `3631313000110408064`, `Unit_Price`. The real times are always kept, so actual and planned can be compared.
- **`Description`** can reach a customer, so it stays short: `Waiting on customer: Process not running`. The full story goes in a deal Note.
- **Lines are only added.** The deal is read right before saving, the lines already there are sent along by `id` only, and it is read again to check. `trigger` is empty. Time already in Time / Parts for the same tech, on any of that day's jobs, is refused, so sending twice can't double it.
- **Several jobs at one site** (Brad, 2026-12-29): the phone can't tell them apart, so the page lists that day's jobs there and he taps the one he is starting, then the next when he switches. If the first tap comes more than 15 minutes after he arrived, it was a switch: the time before it goes by the calendar, or to the only other job. Otherwise the first job starts when he arrived. Tapping another job ends a wait on the one he left. With no taps, the time is split by the meeting times in Zoho and marked to check; if those overlap, nothing is picked. In CapStone, **Start Certificate** can set the job by itself; installs and troubleshooting still need the tap.
- **A job that isn't on the calendar** (Brad, 2026-12-29): **Another job for this customer** lists the customer's other open jobs (not `Closed/Invoiced`, `Completed`, `Completed and Shipped` or `Cancelled by Customer`). Picking one adds a meeting to his own calendar, titled `<customer> - Unplanned - Calibrations & Controls`, one hour long, at the site he is at, and moves his time to it. **Send to Zoho** later sets that meeting to the real times. No participants, `$send_notification` false, and `trigger` empty: the workflow rules `Copy Deal Information On Calendar` (writes the customer's appointment text) and `Materials confirm received task` run on a normal new meeting and aren't needed here. Reports must leave unplanned meetings out of planned against actual, and can count them. The deal has to exist in Zoho already.
- **Weekend, holiday and over 8 hours:** still the regular price. The page says so for weekends and over 8 hours; the higher rate is set on the draft invoice.

Checked on finished invoices 2026-12-29: hourly jobs with no quote bill the Time / Parts hours at the rate, but the line's own Description was replaced by the product's. Quoted jobs and a per-meter calibration followed the quote, and the hours weren't on the invoice at all. So for the Description to reach a calibration invoice, the invoice automation probably has to change. Brad: later. Every invoice is a draft that is approved by hand.

### Shop jobs (Brad, 2026-12-29; built on the time log page, moves into CapStone with the rest)

Replaces the Start / Done button on the deal, which was written but never installed. The phone can't tell what is on the bench, so he taps.

- **Dollar amounts are for Brad and Garrett only** (Brad, 2026-12-29). Everyone else sees "Regular rate" or "No charge", and no amount reaches their page, scripts included. The same rule holds in CapStone.
- **Shop job** lists the `InHouse Lab` deals at `Active`, `Received`, `Waiting for Parts`, `Backlog`, `Needs Followup` or `Awaiting Unit` (that one hidden until picked), with a stage filter. **First in, first out** (Brad): sorted by when the deal first reached `Received` in `Stage_History`, oldest first, then the ones that never did (recurring deals start at `Active`) by `Created_Time`. Tapping one starts it and stops the one before. **Pause** and **Done** stop it; Done opens the review page.
- If he has no meeting for that deal that day, one is added to his calendar: `<customer> - Shop - Calibrations & Controls`, `In-office`, one hour, no map location, no participants, `$send_notification` false, `trigger` empty. **Send to Zoho** sets it to the real times.
- **The phone corrects forgotten taps.** Leaving the shop for 10 minutes or more is left out, and if he never comes back the time stops there. A phone that is only quiet changes nothing. What was left out always shows.
- Two people on one job each have their own time.
- Lines and prices follow Send to Zoho: calibrations at $0. The review page shows the deal's `Duration` as planned, beside what is already in Time / Parts.
- In CapStone, **Start Certificate** can start the shop job by itself.

### After-hours and last-minute jobs (Brad, 2026-12-29; built on the time log page, moves into CapStone with the rest)

Field, shop and after-hours jobs are one process: job (deal), meeting, assets, time, parts, review and send. Only finding the job differs. Assets, readings and parts are built in Results, never in the time log.

- **Find the customer** by name or city (`Accounts` word search), then tap an open job or **Start new job**.
- **I'm there now** saves the browser's location as a location of the day, so time starts at once, and puts the meeting at that spot. **I'm on my way** puts it at the account's `Latitude_Longitude`. After that it is a field job: the phone sees him arrive and leave.
- **A tech may make the deal; Garrett approves it** (Brad). New deals: `Jobs` layout and pipeline, `Active`, owner Garrett, `Deal_Invoice_Status` `TBD`, `Description` starting with `NEEDS APPROVAL.`, type T - shoot, Proj - Replace or Calibrations. Garrett gets a high-priority task due the next day; he approves by changing Invoice Status from TBD and completing it. Time can be sent before that.
- The deal is created with Zoho's automations on, because one of them adds the job number to the name. They were checked on 5018, 5115 and 5128: none writes to the customer. The meeting is created with them off, as for unplanned jobs.
- The same name for the same customer within 12 hours reuses the deal, so a second tap or a dropped connection doesn't make two.
- **Customer not in Zoho:** his time is kept at that spot under the name he types, and Garrett gets a task with the location to set up the customer, deal and meeting. When the meeting is at that spot, the time matches it.
- Not handled: a job that runs past midnight. Each day stands alone, so the part after midnight has to be added by hand.

### Cert review time (Brad, 2026-12-27)

Time spent fixing a certificate or updating its data after it was submitted is added to the deal's Time / Parts, with the Description **`Cert review`**.

- **Its own row:** `Technician` = whoever did the fixing, `Event` = `Working`, `Start`, `Stop`, `Description` = `Cert review` plus the result number (`Cert review CERT1772`).
- **Never counted twice:** if that person's clock is already running on the deal (on site, or the Start / Pause button), no row is added. The running clock already covers it.
- **Kept apart in reports:** field time against the planned time leaves Cert review out. Cert review gets its own total, by tech and by deal.
- **Every fix is tracked,** billed or not, so CAC can see what fixing certificates costs.
- **Some fixes are billed.** Each Cert review row is marked one or the other:

| | Our fix | Customer asked for it |
|---|---|---|
| Example | wrong reading, missing data | new information or a change after the certificate went out |
| `Billable` | `Not Billable` | `Billable` |
| Product and price | none | **Labor Office**, at its price in Zoho ($195/hour on 2026-12-27) |
| On an invoice | never | yes |
| In the cost report | yes | yes |

- **Cost is not the billing rate.** The report multiplies hours by one hourly cost Brad picks. No one's pay is stored in CapStone or Zoho for this.

Proposed, to confirm before the build:

- In Results, the time runs from opening a submitted result to saving the change. Opening one and changing nothing adds no row. After 10 minutes with no change it stops at the last change, so a certificate left open doesn't run up hours.
- A fix made directly in Zoho can't be timed by CapStone. Use the Start / Pause button there, with a **Cert review** choice.
- When the change is saved, CapStone asks **Our fix** or **Customer asked for it**. Nothing is picked ahead of time. Until it is answered, the row is not billed and shows as needing an answer.
- **Deal already Closed/Invoiced:** the row still goes on that deal, so the cost stays with the job. The old invoice is not changed. If it is billable, Garrett gets a Cliq message with the deal, the time and the amount, and he decides whether to send a new invoice.

Checked in Zoho 2026-12-27:

- `Billable` (label **Billable?**, choices `Billable` / `Not Billable`) already exists in Time / Parts but is unused. It must go back on the layout before CapStone writes it, because Zoho drops values sent to a field on no layout (Open items, item 2).
- `Invoiced_T_P` (label **Invoiced T/P**) is not ticked on any of the 200 newest rows, though 150 of them are on Closed/Invoiced deals. It can't be used to tell what was billed unless invoicing starts ticking it.
- Not known yet: how Time / Parts rows get onto an invoice. Before the build, test on one draft invoice that a `Not Billable` row with no product stays off and a `Billable` row shows up.

### Reading them later

- Start to finish is not pure work time. A tech may start an asset, go to lunch, and finish later. Take the tracker's away times out first.
- Two assets can be open at once, so their times can overlap. Never add up asset times to get a job's hours.
- An asset marked Not done has no result, so it has no times.
- Main use: actual minutes by type of instrument, against the 45 minutes per asset planned today.

### Ideas this makes possible (not decided)

- Two deals at one site: use the deal the results belong to instead of asking the tech.
- Time away: a result finished while the phone shows him away means the location needs a second look.
- Job complete question: fill in the answer when every asset on the deal is done.
- In-house work: starting a result (Start Certificate) starts the clock, since the phone can't tell what is on the bench. The clock would still be the one Time / Parts row, not a second one.

### Zoho change needed (not made; needs Brad's approval)

Two date/time fields, **Work Started** (`Work_Started`) and **Work Finished** (`Work_Finished`), on `Certificates`, then `Results1` and `LS_Drawdown` when those slices are built. Checked 2026-12-27: none of the three has a date/time field of its own for this today, only a date (`Date_Performed`). They must be on the layout, because Zoho drops values sent to a field on no layout (Open items, item 2). Read the API names back from Zoho before building, and check they are not on the certificate or report templates.

## Offline download

The whole deal is on the phone before the tech reaches a dead zone.

**When it downloads**

- **Automatically,** while there is signal: when a deal is made the active deal, and when the Results tab opens if this deal's download is missing, incomplete, or older than 60 minutes.
- **Every tab open with signal** also re-reads the deal's asset rows (`get_deal_assets`, one call), so To do and Done show other techs' links without a full download.
- **Refresh from Zoho** on screen 1 runs the full download again by hand.
- A new download replaces the old one only when it finishes. A failed or partial refresh never blanks the list.
- Screen 1 shows the state on one line: `Ready for offline · 51 assets · 7:42 AM`, `Downloading · 34 of 51`, or `Not downloaded — open with signal before leaving`. `Ready for offline` needs the service worker (Offline: every case); until it exists, a complete download shows `Deal downloaded · 51 assets · 7:42 AM`.
- An asset whose download failed is marked on its row, so the tech knows before leaving signal.

**What is downloaded**

| What | Why | Source |
|------|-----|--------|
| Deal asset list and each row's current result link | Screen 1, To do / Done | `Deals.Assets_and_Checklist` |
| Each asset's record | Name, AMD number, serial, and the setup screen's specs | `Equipments`: `Name`, `CAC_Asset_ID`, `Serial_Number`, `Engineering_Units`, `Empty_Distance`, `Span_Distance`, `PV_Zero`, `PV_Span`, `Instrument_Resolution_Increment_Amount`, `Model_AI_Specs`, `Frequency` |
| Each asset's last result | Result type, copy-forward points, last visit's readings | `get_last_results`, full Certificate with `Input` and `Output` rows |
| Reference standards | Standards list, with cal due dates and use counts | `get_standards` (`Internal_Assets` fields plus Certificate use counts) |
| Picklist choices | Tolerance Standard Used, Instrument Type, Not done reasons | Zoho field metadata |

**What needs signal**

| Needs signal | Offline fallback |
|--------------|------------------|
| Reading numbers from a photo | Photo is kept; the tech types the value |
| Reading the AMD label from a photo | Tap the asset in the To do list, or search the downloaded list by AMD number, name, or serial |
| Adding an asset that is not on the deal | Not available offline; screen says so |
| Uploads to Zoho and WorkDrive | Queued in Pending Sync; sent when signal returns |

- Standards' cal due dates are checked against the downloaded dates offline and checked again against Zoho at sync.
- Storage size: asset records and results are text and small; only photos are large, and those are already in IndexedDB. `compressPhoto()` makes 800 px JPEGs, about 80 KB each, so a 51-asset deal at 10 photos per asset is about 40 MB across all phones.

### Offline: every case (added 2026-11-23)

Goal (Brad): once the deal is downloaded, any number of techs can work it at the same time with no signal, and nothing goes wrong when they sync.

| Case | What happens |
|------|--------------|
| **App reloads or the phone closes the tab with no signal** | CapStone has no service worker today, so a reload offline shows the browser's "no connection" page. **Add a service worker** that caches `FieldPro.html`, `src/*.js`, `src/styles.css`, the fonts and jsPDF. `Ready for offline` on screen 1 shows only when the app files **and** the deal are both on the phone. Bump the service worker cache with `FP_VERSION`. |
| **Phone clears website data** | Call `navigator.storage.persist()` when the deal downloads. Screen 1 shows free space from `navigator.storage.estimate()` and warns at 80% full. |
| **Two phones sync the same asset in the same second** | Both may check, find nothing, and create. After every create, CapStone checks again. If the asset now has 2 results on this deal, the earlier one is linked, the later phone asks `Keep Greg's · Keep mine · Keep both for office review`, and the repair step never picks between them on its own. |
| **Everyone walks out and syncs at once** (e.g. 4 phones × 13 assets = 52 links on one deal) | Each phone sends all of its deal row links in **one** write, then reads back. Retries wait a random 2–10 seconds so phones don't collide again. Repair on open fills anything left. |
| **A result never leaves a phone** (tech goes home, app not opened) | No other phone can repair what it never received. Every tab's header shows `3 results not uploaded` until they are. The deal won't show 100% done on screen 1 of any phone while a phone that started an asset (In progress mark sent before going in) hasn't uploaded it. Rule for techs: don't leave the site's parking lot until it says `All uploaded`. |
| **Asset in the building that isn't on the deal** | The download also takes every asset at the deal's account (not only the deal's rows), so it can be found offline. **Add to this deal** is queued and sent with the result. A brand-new asset not in Zoho still needs signal. |
| **One tech marks Not done, another does the result** | The result wins. The `Fullfillment_Details` reason is cleared and both techs see a note on the row. |
| **Photos for the same deal from several phones** | The deal's WorkDrive folder is found or created during the download, while there is signal, so phones never each create one. Filenames include the certificate number (`AMD3126_CERT1741_In_10.0_AsFound.jpg`), so "Keep both" never overwrites a photo. Result data uploads before photos. |
| **CapStone update released while techs are offline** | An update never clears or rewrites unsent work. Drafts carry a format number; a new version reads old drafts. The new version loads only after the phone has nothing waiting to upload. |
| **Phone lost or broken before it ever gets signal** | The only case that loses work. Nothing on another phone can recover it. |

### iPhone

All of the above works on iPhone (Safari and Chrome on iPhone use the same WebKit engine). iPhone-specific rules:

- **Use CapStone from the Home Screen icon, never a Safari tab.** Safari deletes a website's stored data after 7 days without a visit; Home Screen web apps have their own counter. iOS 17+ grants `navigator.storage.persist()` mainly to Home Screen web apps.
- **Add a web app manifest** (`manifest.webmanifest`, `"display": "standalone"`, icons) and link it from `FieldPro.html`. Without it the Home Screen icon may just open a Safari tab.
- **Home Screen and Safari don't share storage.** A deal downloaded in Safari is not in the Home Screen app. CapStone shows a warning when it is opened in a Safari tab on an iPhone.
- **No background uploads on iPhone.** iOS has no Background Sync, so uploads only run while CapStone is open on screen. When signal returns, the tech opens CapStone and waits for `All uploaded`.
- Field test runs on at least one iPhone and one Android phone.

Field test addition: during the 2-phone airplane-mode test, force-close CapStone on one phone and reopen it while still in airplane mode. It must open on the same asset and point.

## Tab standards

- Field auto-advance on every input. Exception: after a value is confirmed on Photo check, focus goes to the next empty tile, not the next DOM field.
- Workflow card, help box, RBAC toggle (`isTabAllowed("results")`), `initNoAutofill()` — same as Assets.

---

## First slice

In this slice:

1. Tab in place after Assets, active deal row, deal asset list with counts, automatic offline download.
2. Scan by AMD label, search and tap fallbacks, result type picker with Certificate working.
3. Certificate create and edit with Input and Output rows, copy-forward, last-visit lines, drift.
4. Photo read and confirm, WorkDrive upload.
5. Deal row link, Not done reasons.
6. Autosave to the phone, background sync, Save now, status line, Pending Sync, re-read of Zoho's tolerance results.

Not in this slice: Result 1, LS Drawdown, QR codes on labels, report or PDF generation, approval steps, the meter connection (only the hidden Read from meter button is built).

Zoho changes this slice depends on (made by Brad or with his approval, not by the build): the **Deal** lookup on Certificates, Results 1 and LS Drawdown Results; the tolerance basis fields and formulas, and the optional asset fields for Accuracy %, Accuracy Basis, and the three Customer Tolerance fields. The meter slice adds one more later (Zoho changes for the meter slice).

Later slices: **LS Drawdown** next (one form, no subform; a lift station with several pumps needs more than the row's single `LS_Drawdown_Result` slot — decide before building). **Result 1** last (12 meter types gated by `Result_Type`; one printout photo read into many fields).

### Idea for later: one Certificate for every result (parked 2026-11-23)

**Brad (2026-11-23): continue with the current plan for now** — Certificates, then LS Drawdown, then Result 1 as separate modules. Kept here for a later decision.

Instead of building LS Drawdown and Result 1 as separate save paths, new results of those kinds become Certificates with a test method. Brad confirmed (2026-11-23) that customers and regulators, including the MPCA, don't require a specific report layout for drawdowns or meter verifications.

Last 12 months: 579 Certificates (Flow 219, Pressure 100, Gas 107, Temperature 81, Scale 36, General 36), 708 Result 1 (Rosemount SIM 259, Clamp-On 129, Siemens MAG SIM 95, Rosemount Smart 66, E H Mag 100 Ser 49, Badger Mag 35, E H Mag 10 50 Ser 24, MFE / Krohne SIM 23, ABB/FP SIM 11, Toshiba Mag Meter 11, Flow Test Rig 5, Flume, Weir, OCM 1), 27 LS Drawdown.

| Kind | Fits the Certificate as |
|------|-------------------------|
| Result 1 simulator and comparison types (SIM types, Clamp-On, Flow Test Rig) | Input/Output points: simulated or reference flow is the nominal, the meter's reading is As Found / As Left |
| Result 1 verification types (e.g. Rosemount Smart, E+H) | A new **Checks** subform: check name, measured value, low limit, high limit, unit, pass/fail; printout photo attached |
| LS Drawdown | Drawdown inputs (wet well size, level drop, time) → CapStone calculates the reference flow; the meter's flow is the reading; **one point per pump**, so the deal row's single slot is no longer a problem |

Zoho changes it needs on Certificates: a **Method** picklist (Comparison, Simulator, Verification, Drawdown), the **Checks** subform, and drawdown input fields. Old Result 1 and LS Drawdown records stay where they are and are still read for "last result". To check before approving: report templates, the deal report page, and any Zoho workflows or reports that read Results1 or LS_Drawdown. Each of the 12 Result 1 types gets mapped field by field with Brad before building.

If adopted later, the LS Drawdown Deal-field layout step and the multi-pump decision would no longer be needed. Until then both still apply.

---

## Open items — settle before or during the build

1. **Deal subform write shape.** `link_equipment_to_deal` reads all rows and PUTs all rows back — the same pattern that can put old values back. Test on a copy deal whether a PUT containing only one row (`id` + `Certificate`) leaves the other rows untouched. If yes, `set_deal_row_result` sends one row. If no, it re-reads immediately before writing and sends back only `id` plus the changed field for every row. Either way, read back and retry (rule 3); the repair step (rule 4) is the backstop. Change `link_equipment_to_deal` to the same pattern. **Answered 2026-12-21:** updating one row by its `id` through Zoho's API left the other 18 rows of job 5080 and the other 62 of job 4928 untouched.
2. **Fields the proxy already writes — answered 2026-12-04.** Both still exist on `Assets_and_Checklist`, but neither is on any layout. **Corrected 2026-12-21:** a field on no layout does not accept API writes. Zoho answers `SUCCESS`, updates the row's Modified Time, and drops the value; reads leave the field out. Never store anything in a field that is on no layout (type `unused` in the field list):
    - `Instrument_Description` (label Instrument Description): last filled March 2022.
    - `If_not_completed_why` (label Fulfillment Notes, tooltip "If asset was not completed, why?"): last filled June 2025. The `Fullfillment_Details` picklist replaced it from April 2025.
    - None of the 1,983 deal rows added since 2025-10-01 holds CapStone's text (`Added from CapStone`, `Replaced instrument during this visit.`) in either field.
    - Build: when `link_equipment_to_deal` changes to the one-row pattern (item 1), it stops sending both fields. The Results tab never writes them (v429 tried, and nothing was saved; v431 uses `Confirmed_This_Visit`).
    - Assets tab deal note — decided (Brad, 2026-12-04): the **Deal Asset Notes** box (`asset-deal-notes`) and the replacement details built by `assetDealDescription()` go to the deal as a Zoho Note (existing `save_note`), not to the asset row. A note is written only when the tech typed one or the asset is a replacement; the old `Added from CapStone` default is dropped. Offline, the note queues in Pending Sync with the link. Part of the Assets fixes.
3. **Certificate name — answered 2026-12-04.** Zoho builds it (Brad): the workflow rule **Create Certificates Name** runs on every create and names the record `<Certificate_Number> <asset name>` (CERT1772, created 2026-12-01, became `CERT1772 AMD2575 Effluent Flow Discharge 2 1 Other Flow Meter Propeller`). A second rule, **Create Certificate Name**, also runs on create.
    - `Name` is still a required text field, so `create_certificate` sends the asset's name as a placeholder and never sets `Name` again. The create must not turn off workflow triggers.
    - The same rule sets `Cert_Status` to `Draft` on create. So CapStone always creates as `Draft` and submits with a separate update (Save sequence), including a result submitted offline. A create sent as `Submitted` would come back as `Draft`.
4. **Technician — answered 2026-12-04.** Match the tech's name from the `Internal_Assets.Users` picklist to an **active** Zoho user with the same full name (GET `users?type=ActiveUsers`); never use a disabled user. Results since 2025-01-01 confirm the matches:

    | Picklist name | Zoho user id | Certificates / Result 1 since 2025-01-01 |
    |---------------|--------------|------------------------------------------|
    | Brad White | `3631313000000183017` (bradwhite@) | 146 / 59 |
    | Greg Freie | `3631313000108467001` | 385 / 461 |
    | Daniel Olson | `3631313000080144001` | 169 / 821 |

    - A second Brad White user (`3631313000042126001`, sales@) is disabled; matching active users only skips it.
    - Dan Torchia, Troy Staaf and Warren Hanson are disabled in Zoho and have no results since 2025-01-01. `Spare` has no user. With no active match, Setup asks the tech to pick an active Zoho user.
    - Garrett White — decided (Brad, 2026-12-04): not added to the `Users` picklist. Garrett does corrections, not calibrations; on a correction the Technician stays as it was, or he picks who it should have been. (12 Certificates and 1 Result 1 since 2025-01-01 list Garrett as Technician; not reviewed.)
5. **Tolerance formulas — answered 2026-12-11.** See Tolerance and status. The API does not return the expressions for `Min`, `Max`, `Formula_3`, `As_Left_In_Tol`. Copy them from Zoho setup so the preview matches exactly, including how `Division` is used.
6. **Zero points and Division — answered 2026-12-11.** Zoho uses the larger of the % amount and `Division`, so a zero point gets the Division. Brad: a zero point gets whatever tolerance or division is entered on the certificate. Percent of span covers the tolerance part. Still to confirm: how the Zoho formula uses `Division` (sampled record has 0).
7. **Standards — answered 2026-12-04.** Submit needs at least 1 standard; for `Gas Monitor/Sensor` a Test Gas Lot Number counts instead. See Standard required to submit.
---

## Tests

Add `tests/results-tab.js` and add it to the Testing rules list. It must cover:

- tolerance source: Customer Supplied Tolerances never takes the asset spec; it copies from the last certificate only when that one also used customer tolerances
- copy-forward: readings, notes, and status never carry over; `Cert_Status` is `Draft`; date and technician are reset
- retired Results 2 as last result → Certificate pre-selected; no past result → nothing pre-selected
- As Left Status default for the three cases, and the override confirmation
- `As_Left_Status` is sent as `Pass` / `Fail` / `ADJUSTED WITHIN NOMINAL TOLERANCE`, never the display labels
- a value is on the phone before any network call; a failed sync loses nothing and retries as an update
- payload uses `Value` on Input and `Applied` on Output, `Input_Notes` / `Output_Notes` for the unit
- applied value: Read from photo puts the standard's display in `Value` and leaves `Description` as the point's name; a copied-forward `Value` is replaced by the As Found pass's applied value
- As Left correction: a shift within the point's tolerance saves reading + (`Value` − As Left applied value), shifts an mA Output row's As Left by the same amount, and adds one Customer Notes line; a bigger shift is not corrected and asks to re-apply; `Value` never changes in the As Left pass
- drift uses errors (reading − `Value`), not raw readings
- technician: the picklist name maps to the active Zoho user with the same full name; a disabled user is never sent; no match asks the tech
- standards: Submit is blocked with no standard, except `Gas Monitor/Sensor` with a Test Gas Lot Number; the list puts this tech's most-used first, then everyone's, and a pick on this phone counts before the next download
- create sends `Name` = the asset's name and `Cert_Status` = `Draft`; submit, online or after an offline submit, is a separate update to `Submitted`
- a retried save with a stored id updates and does not create
- start and finish times: an offline submit keeps the time it was tapped, not the upload time; a retry or a correction changes neither; **Save draft** sets no finish; doing a calibration writes no Time / Parts row
- time per asset: opening, scanning or viewing an asset changes no time; Start Certificate starts it, with or without signal; starting a second stops the first; the first change in a result in progress moves the time back; time away is taken out; assets plus `Not on an asset` equals the job total
- waiting: pauses the asset's time and never adds to the job's total; one at a time; works offline and keeps the tap time; sent twice counts once; a reading during a wait asks but never blocks; never on a customer copy
- Cert review: changing a submitted result adds one `Cert review` row; opening one without a change, or while that person's clock is running on the deal, adds none; a retry never adds a second
- filename rule is stable across a retake
- two phones: two results saved at the same moment on different assets of one deal both end up linked; a stale write that blanks a link is repaired on the next deal open
- same asset on two offline phones: the second sync asks before creating, and nothing is deleted
- offline: with the network off after the download, an asset can be found, set up from its downloaded specs and standards, read, and submitted; the result uploads when the network returns
- Read from meter: not rendered when `RESULTS_FLAGS.meterRead` is `false`, or when `navigator.bluetooth` is missing; when hidden, auto-advance order is unchanged

Field test before any real job: **1 copy deal, 5 assets** — one with a previous Certificate, one whose last result is Results 2, one with no result, one not on the deal, one marked Not done. Do one of the five in airplane mode from download to submit. Then a second test: **2 phones, same copy deal, both in airplane mode,** each doing 3 different assets and both doing 1 shared asset; turn signal back on for both at once and check that all 7 results are in Zoho, every row is linked, and the shared asset asked before keeping both. Check each Certificate and the deal rows in Zoho, then log it in `docs/CAPSTONE_FIELD_TEST_LOG.md`.

---

## Docs to update with the build

`README.md`, `docs/CAPSTONE_CHANGELOG_AND_ROADMAP.md`, `docs/CAPSTONE_PROGRAM_REVIEW_CHECKLIST.md` (new Results section), `docs/CAPSTONE_DEVELOPMENT_RULES.md` (pointer to this file, draft key, auto-advance exception, test in the list), `docs/WO_TAB_DESIGN.md` ("Later: Result 1 / drawdown / cal cert" now points here). Bump `FP_VERSION` and the cache-busting query strings.
