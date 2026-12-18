/**
 * The gallery: sketches the tests draw and check, kept in one list so the package's gallery (`pnpm gallery`, written
 * to `packages/sketch/gallery/`) shows the same ones. Not part of the package's entry, so not in the app's bundle.
 */

export interface GallerySketch {
  /** The file name in the gallery, without its extension. */
  name: string;
  text: string;
}

export const A_REQUEST = `title: A request
alt: A user calls the API, which reads the database.
user = circle "User"
api = rect "Orders API" fill blue
db = rect "Database" round
row user api db gap 30
user -> api "HTTPS"
api -> db
step: The request travels
flow user -> api -> db
highlight db`;

export const PLACING_AN_ORDER = `title: Placing an order
client = rect "Web client"
api = rect "API gateway" fill blue
auth = rect "Auth service"
orders = rect "Orders service"
stock = rect "Stock service"
db = rect "Orders DB" round
cache = circle "Cache"
client -> api "HTTPS"
api -> auth "check token"
api -> orders
api -> stock
orders -> db "write"
stock -> cache
orders -> stock --> db
layout graph down`;

/**
 * The five VSEPR shapes as plain definitions: bonds placed by `polar`, those out of the page as `wedge` and into it
 * as `hash`. Nothing here is special to chemistry.
 */
export const VSEPR_BY_HAND = `size 400 200
def bond $t: line {polar((0, 0), 8, $t)} {polar((0, 0), 30, $t)}
def front $t: line {polar((0, 0), 8, $t)} {polar((0, 0), 30, $t)} wedge
def back $t: line {polar((0, 0), 8, $t)} {polar((0, 0), 30, $t)} hash
def atom $t $x: circle 6 "$x" small at {polar((0, 0), 37, $t)}
def linear:
  circle 8 "Be"
  bond 0; bond 180; atom 0 "F"; atom 180 "F"
def trigonal:
  circle 8 "B"
  repeat $k 0..2:
    bond {90 + $k * 120}
    atom {90 + $k * 120} "F"
def tetrahedral:
  circle 8 "C"
  let $up = 90
  let $side = $up + 109.5
  let $away = ($up + $side) / 2 + 180
  bond $up; bond $side; front {$away - 20}; back {$away + 20}
  angle {polar((0, 0), 1, $up)} (0, 0) {polar((0, 0), 1, $side)} 14 "109.5°"
def bipyramid:
  circle 8 "P"
  bond 90; bond 270; bond 180; front 330; back 30
def octahedral:
  circle 8 "S"
  bond 90; bond 270; front 210; front 330; back 30; back 150
a = linear at (40, 60)
b = trigonal at (120, 60)
c = tetrahedral at (200, 60)
d = bipyramid at (280, 60)
e = octahedral at (360, 60)`;

export const WEB_APP = `use systems
title: A three-tier web app
u = user "Learner"
c = client "Browser"
lb = balancer "LB"
a1 = server "App 1"
a2 = server "App 2"
k = cache "Redis"
db = database "Postgres"
u -> c
c -> lb "HTTPS"
lb -> a1; lb -> a2
a1 -> k; a2 -> k
a1 -> db; a2 -> db
layout graph`;

export const QUEUE = `use systems
title: Work through a queue
net = cloud "Public internet"
api = service "Orders API"
q = queue "Jobs"
w = server "Worker"
db = database "Order history"
net -> api -> q -> w -> db
step: An order arrives
flow net -> api -> q
step: A worker takes it
flow q -> w -> db
layout graph down`;

export const MOLECULE_SHAPES = `use chemistry
title: Water and methane
w = bent "O" "H" at (40, 50)
m = tetrahedral "C" "H" at (140, 60)
a = pyramidal "N" "H" at (240, 50)
row w m a gap 40`;

export const BONDS = `use chemistry
title: Double and triple bonds, and a ring
let $c = (60, 40)
let $o1 = (20, 40)
let $o2 = (100, 40)
atom "O" at $o1; atom "C" at $c; atom "O" at $o2
double $o1 $c; double $c $o2
let $n1 = (160, 40)
let $n2 = (200, 40)
atom "N" at $n1; atom "N" at $n2; triple $n1 $n2
b = benzene at (260, 40)`;

export const EQUATIONS = `use chemistry
title: Two reactions
r = text "2 H₂ + O₂"
y = yields "spark"
p = text "2 H₂O"
row r y p at (100, 30)
n = text "N₂ + 3 H₂"
e = equilibrium ""
h = text "2 NH₃"
row n e h at (100, 70)`;

export const SERIES_CIRCUIT = `use circuits
title: A series circuit
bat = battery "6 V" at (110, 120)
sw = switch "S" at (50, 30)
l = lamp "Lamp" at (110, 30)
r = resistor "R" at (170, 30)
c1 = corner at (10, 30); c2 = corner at (10, 120)
c3 = corner at (210, 30); c4 = corner at (210, 120)
bat.a -- c2 -- c1 -- sw.a
sw.b -- l.a; l.b -- r.a
r.b -- c3 -- c4 -- bat.b
step: Close the switch: a current flows
flow bat.b -> c4 -> c3`;

export const PARALLEL_CIRCUIT = `use circuits
title: Two lamps in parallel
l1 = lamp "L1" at (110, 30)
l2 = lamp "L2" at (110, 75)
bat = cell1 "" at (110, 130)
am = ammeter "" at (40, 130)
c1 = corner at (60, 30); j1 = junction at (60, 75); c2 = corner at (10, 130)
c3 = corner at (160, 30); j2 = junction at (160, 75); c4 = corner at (160, 130)
c5 = corner at (10, 75)
l1.a -- c1 -- j1 -- l2.a
l1.b -- c3 -- j2 -- l2.b
j2 -- c4 -- bat.b
bat.a -- am.b
am.a -- c2 -- c5 -- j1`;

export const CIRCUIT_PARTS = `use circuits
title: The parts
r = resistor "R"; c = capacitor "C"; i = inductor "L"; d = diode "D"; v = voltmeter "V"; g = ground
row r c i d v g gap 14 at (160, 30)`;

export const ANIMAL_CELL = `use biology
title: An animal cell
c = cell "Animal cell" at (100, 60)
step: Its nucleus holds the DNA
highlight c.nucleus`;

export const LIVING_PARTS = `use biology
title: Parts of living things
n = neuron "Neuron"
d = dna "DNA"
m = membrane "Cell membrane"
mi = mitochondrion "Mitochondrion"
row n d m mi gap 20 at (210, 50)`;

export const MITOSIS = `use biology
title: Mitosis
size 460 90
step: Interphase: the cell copies its DNA
i = interphase "Interphase"
step: Prophase: the chromosomes condense
p = prophase "Prophase"
step: Metaphase: they line up across the middle
m = metaphase "Metaphase"
step: Anaphase: the copies are pulled apart
a = anaphase "Anaphase"
step: Telophase: two nuclei form, and the cell divides
t = telophase "Telophase"
row i p m a t gap 12 at (230, 60)`;

export const FOOD_WEB = `use biology
title: A food web
g = producer "Grass"
r = consumer "Rabbit"
h = consumer "Grasshopper"
b = consumer "Bird"
f = consumer "Fox"
d = decomposer "Fungi"
g -> r; g -> h; h -> b; r -> f; b -> f; f -> d
layout graph down`;

/** A tall block in front of a low one, as a technical drawing: from the front, the low block's top edge is hidden. */
export const STEPPED_BLOCK = "views front top right\nbox 40 10 20 at (0, -5, 10)\nbox 40 10 10 at (0, 5, 5)";

export const GALLERY: GallerySketch[] = [
  { name: "a-request", text: A_REQUEST },
  { name: "placing-an-order", text: PLACING_AN_ORDER },
  { name: "web-app", text: WEB_APP },
  { name: "queue", text: QUEUE },
  { name: "molecule-shapes", text: MOLECULE_SHAPES },
  { name: "vsepr-by-hand", text: VSEPR_BY_HAND },
  { name: "bonds", text: BONDS },
  { name: "equations", text: EQUATIONS },
  { name: "series-circuit", text: SERIES_CIRCUIT },
  { name: "parallel-circuit", text: PARALLEL_CIRCUIT },
  { name: "circuit-parts", text: CIRCUIT_PARTS },
  { name: "animal-cell", text: ANIMAL_CELL },
  { name: "living-parts", text: LIVING_PARTS },
  { name: "mitosis", text: MITOSIS },
  { name: "food-web", text: FOOD_WEB },
  { name: "stepped-block", text: STEPPED_BLOCK },
];
