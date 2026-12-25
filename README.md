# Flowsheet Diff

**Which compressor setting changed, which inlet moved, and what sits downstream?** Compare two NeqSim-style process JSON files by equipment name. Review the exact source paths before running another simulation.

[Open the interactive comparison](https://4onv.github.io/flowsheet-diff/) · [Download the offline HTML](https://github.com/4onv/flowsheet-diff/releases/latest/download/index.html) · [CLI and examples](https://github.com/4onv/flowsheet-diff/releases/latest)

![Synthetic compressor revision with a changed pressure, rewired cooler and added separator](preview.png)

## Try the synthetic example

1. Select **K1**. Outlet pressure changes from 20 to 25. The revised network has a separator V1 and cooler E1 downstream of K1.
2. Select **E1**. The cooler moved from array index 2 to 3. Its inlet changed from K1.outlet to V1.gasOut. Both source paths are shown.
3. Filter by **Model** to see the two composition changes. **Save JSON** includes all five edits, even when you filter the list. **Print list** uses the visible rows with abbreviated values.
4. Choose **Compare files** to paste or open local JSON files. Use **Swap sides** to review a rollback.

The browser uses local files, with no uploads or dependencies. The [base](base.json) and [revision](revision.json) are invented process inputs. No simulator has evaluated them. Keep your reports private if your flowsheets contain proprietary data.

## Command line and CI

Download `diff.js`, `base.json` and `revision.json` from the release, or clone this repository. Use Node.js 22 or 24.

```sh
node diff.js base.json revision.json
node diff.js base.json revision.json --json > review.json
node diff.js base.json revision.json --check
```

The last command intentionally exits **1** for the sample. With `--check`, exit 1 means at least one edit, including equipment reordering. Without it, a completed comparison exits 0. Invalid input or usage exits 2. Inlet warnings alone do not change the exit code. Run `node --test` from a checkout for the test suite.

The JSON report contains every change with its kind, equipment name or null for model-level changes, relative field path and both source locations. A missing side is null. A present JSON null has a pointer and a null value. Order entries show only the names of retained units in each order. The impact section lists reachable units on each side by changed equipment name. Warnings identify references skipped during tracing.

## What counts as a change?

- Use two **input definitions** with a top-level `process` array of objects. Every unit needs a nonempty string `type` and a unique, trimmed, case-sensitive `name` of up to 100 characters. See the [NeqSim input format](https://github.com/equinor/neqsim/blob/master/docs/integration/mcp_server_guide.md).
- Units match by name. Renames appear as removals and additions. Reordering retained units is a single order change. Inserting a new unit does not generate edits on every subsequent row.
- Keys outside `process`, including fluid properties and model metadata, are compared recursively. Object key order and equivalent decimal spellings are ignored. Other arrays are compared as complete ordered values, keeping quantities and units together. No tolerance, unit conversion or default expansion is applied.
- Downstream traversal follows string `inlet` and `inlets` references or lists of them. Exact names and dotted outlet references are recognized. Multiple possible name prefixes generate a warning. Traversal handles cycles and returns each reachable unit once. Port validity, control relationships and other connection fields are outside this graph.
- Limits per input are 500 kB of UTF-8, 500 units, 32 nesting levels, keys up to 180 characters and numeric tokens up to 100 characters that round-trip through JSON numeric serialization. Duplicate keys and comparisons over 2,500 changes are rejected. A leading UTF-8 BOM is accepted.

This is a structural review. It cannot compare opaque saved-state wrappers, validate equipment specifications, prove physical equivalence or predict affected outputs. Opening a checkout locally requires both `index.html` and `diff.js`. The release HTML runs alone.

[Research and independent example check](docs/research-2026-12-24.md) · [MIT license](LICENSE)
