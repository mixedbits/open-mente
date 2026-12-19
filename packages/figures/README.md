# Figures

Draw a diagram or chart by writing one JSON object. Say **what** is in it; never give positions, sizes, colours or
fonts. Ids are short and unique; labels are plain text.

## Diagrams: `architecture`, `state`, `flow`

```json
{"type":"architecture","title":"Web app",
 "nodes":[{"id":"lb","label":"Load balancer","kind":"loadbalancer"},
          {"id":"api","label":"API","detail":"3 pods","kind":"service","group":"vpc"},
          {"id":"db","label":"Postgres","kind":"database","group":"vpc"}],
 "groups":[{"id":"vpc","label":"VPC"}],
 "edges":[{"from":"lb","to":"api","label":"HTTPS"},
          {"from":"api","to":"db","style":"async"}]}
```

- `nodes`: `id`, `label`, optional `detail` (second line), `kind`, `group`.
- Architecture `kind`: user, client, mobile, cdn, loadbalancer, gateway, service, api, function, worker, queue, cache,
  database, storage, search, auth, external, monitor, mail, scheduler, model, file.
- Flow `kind`: start, end, decision, io; default is a step.
- State: every node is a state. An edge from `"*"` marks the initial state; an edge to `"*"` a final one. An edge
  from a state to itself is a loop.
- `groups`: `id`, `label`, optional `parent` (groups nest). An edge may name a group.
- `edges`: `from`, `to`, optional `label`, `style` (`sync`, `async` dashed, `data` dotted), `arrows` (`both`, `none`).
- Optional `direction`: `right` or `down`. Optional `title`, `subtitle` on every figure.

```json
{"type":"state","nodes":[{"id":"idle","label":"Idle"},{"id":"run","label":"Running"}],
 "edges":[{"from":"*","to":"idle"},{"from":"idle","to":"run","label":"start"},
          {"from":"run","to":"run","label":"tick"},{"from":"run","to":"*","label":"done"}]}
```

## `sequence`

```json
{"type":"sequence",
 "participants":[{"id":"u","label":"User","kind":"user"},{"id":"api","label":"API"}],
 "messages":[{"from":"u","to":"api","label":"POST /login"},
             {"note":"Checks the password","over":["api"]},
             {"from":"api","to":"u","label":"200 OK","kind":"reply"}]}
```

Message `kind`: `sync` (default), `reply` (dashed, ends the call), `async`.

## Charts: `bar`, `line`, `area`, `scatter`, `pie`, `donut`, `histogram`, `plot`

All take `title`, `subtitle`, `source`, `xLabel`, `yLabel`, `unit` (`"%"`, `"$"`, `"ms"`). At most 6 series.

```json
{"type":"bar","title":"Sales","unit":"$","x":["Q1","Q2"],"stacked":false,
 "series":[{"name":"2024","values":[120,150]},{"name":"2025","values":[140,180]}]}
```

- `bar`, `line`, `area`: `x` (names, or numbers for line/area) and `series[].values`, one per x. `null` leaves a gap.
- `scatter`: `series[].points` as `[x, y]` pairs; `"trend": true` adds a fitted line.
- `pie`, `donut`: `"slices":[{"label":"A","value":3}]`.
- `histogram`: `"values":[...]`, optional `bins`.
- `plot`: `"functions":[{"label":"sin x","expr":"sin(x)"}]`, `"domain":[-6,6]`, optional `"range"`. Expressions use
  `x`, `pi`, `e`, `+ - * / ^`, and sin, cos, tan, exp, ln, log, sqrt, abs.
