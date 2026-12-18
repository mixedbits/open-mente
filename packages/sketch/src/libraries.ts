/**
 * Libraries for subjects (SK6), written in the sketch language itself: plain defs a sketch brings in with
 * `use chemistry`, read by the same reader under the same limits. Each def is drawn around (0, 0) and takes a label
 * unless it says otherwise; names starting with `_` are helpers of the library's own.
 */

const SYSTEMS = `
def client $label: rect "$label" round blue
def server $label: rect "$label" green fill
def service $label: rect "$label" round teal fill
def database $label:
  let $w = {max(26, min(len($label), 80) * 2.6 + 6)}
  ellipse $w 6 at (0, -10) orange fill
  line (-$w, -10) (-$w, 10) orange
  line ($w, -10) ($w, 10) orange
  path "M -$w 10 Q 0 22 $w 10" orange
  text "$label" at (0, 4) small
def queue $label: rect "$label" purple bold
def cache $label: rect "$label" red round dashed
def balancer $label: circle "$label" teal fill
def user $label:
  circle 5 at (0, -12)
  path "M -9 3 Q -9 -5 0 -5 Q 9 -5 9 3 Z"
  text "$label" at (0, 12) small
def cloud $label:
  let $c = {max(20, min(len($label), 80) * 2.6 - 2)}
  let $o = {$c + 12}
  let $t = {$c + 2}
  path "M -$c 10 C -$o 10 -$o -4 -$c -3 C -$c -14 -4 -16 0 -8 C 4 -16 $t -14 $c -3 C $o -4 $o 10 $c 10 Z" gray
  text "$label" at (0, 2) small
`;

const CHEMISTRY = `
def atom $el: circle 10 "$el"
def single $a $b: line {toward($a, $b, 11)} {toward($b, $a, 11)}
def double $a $b:
  line {perp($a, $b, toward($a, $b, 11), 2)} {perp($a, $b, toward($b, $a, 11), 2)}
  line {perp($a, $b, toward($a, $b, 11), -2)} {perp($a, $b, toward($b, $a, 11), -2)}
def triple $a $b:
  single $a $b
  line {perp($a, $b, toward($a, $b, 11), 3)} {perp($a, $b, toward($b, $a, 11), 3)}
  line {perp($a, $b, toward($a, $b, 11), -3)} {perp($a, $b, toward($b, $a, 11), -3)}
def wedge $a $b: line {toward($a, $b, 11)} {toward($b, $a, 11)} wedge
def hash $a $b: line {toward($a, $b, 11)} {toward($b, $a, 11)} hash
def _arm $t $x:
  single (0, 0) {polar((0, 0), 40, $t)}
  atom $x at {polar((0, 0), 40, $t)}
def _front $t $x:
  wedge (0, 0) {polar((0, 0), 40, $t)}
  atom $x at {polar((0, 0), 40, $t)}
def _back $t $x:
  hash (0, 0) {polar((0, 0), 40, $t)}
  atom $x at {polar((0, 0), 40, $t)}
def _pair $t:
  dot 1.2 at {perp((0, 0), polar((0, 0), 1, $t), polar((0, 0), 15, $t), 3)}
  dot 1.2 at {perp((0, 0), polar((0, 0), 1, $t), polar((0, 0), 15, $t), -3)}
def linear $c $x: atom $c; _arm 0 $x; _arm 180 $x
def bent $c $x: atom $c; _arm 217.75 $x; _arm 322.25 $x; _pair 55; _pair 125
def trigonal $c $x: atom $c; _arm 90 $x; _arm 210 $x; _arm 330 $x
def pyramidal $c $x: atom $c; _arm 199.5 $x; _front 304.75 $x; _back 344.75 $x; _pair 90
def tetrahedral $c $x: atom $c; _arm 90 $x; _arm 199.5 $x; _front 304.75 $x; _back 344.75 $x
def bipyramid $c $x: atom $c; _arm 90 $x; _arm 270 $x; _arm 180 $x; _front 330 $x; _back 30 $x
def octahedral $c $x: atom $c; _arm 90 $x; _arm 270 $x; _front 210 $x; _front 330 $x; _back 30 $x; _back 150 $x
def benzene:
  regular 6 22
  circle 13
def yields $label: arrow (-22, 0) (22, 0) "$label"
def equilibrium $label:
  line (-22, -2) (22, -2)
  line (22, -2) (16, -7)
  line (22, 2) (-22, 2)
  line (-22, 2) (-16, 7)
  text "$label" at (0, -12) small
`;

/** Each part's ends are \`a\` (left) and \`b\` (right), 20 from its centre, to link with \`--\`. */
const CIRCUITS = `
def resistor $label:
  line (-20, 0) (-12, 0) (-10, -5) (-6, 5) (-2, -5) (2, 5) (6, -5) (10, 5) (12, 0) (20, 0)
  text "$label" at (0, -13) small
  a = dot 0.75 at (-20, 0); b = dot 0.75 at (20, 0)
def capacitor $label:
  line (-20, 0) (-3, 0); line (3, 0) (20, 0)
  line (-3, -9) (-3, 9) thick; line (3, -9) (3, 9) thick
  text "$label" at (0, -16) small
  a = dot 0.75 at (-20, 0); b = dot 0.75 at (20, 0)
def inductor $label:
  line (-20, 0) (-16, 0); line (16, 0) (20, 0)
  repeat $i 0..3: arc 4 0 180 at ({$i * 8 - 12}, 0)
  text "$label" at (0, -12) small
  a = dot 0.75 at (-20, 0); b = dot 0.75 at (20, 0)
def cell1 $label:
  line (-20, 0) (-2, 0); line (2, 0) (20, 0)
  line (-2, -10) (-2, 10); line (2, -5) (2, 5) thick
  text "$label" at (0, -17) small
  a = dot 0.75 at (-20, 0); b = dot 0.75 at (20, 0)
def battery $label:
  line (-20, 0) (-6, 0); line (-2, 0) (2, 0) dotted; line (6, 0) (20, 0)
  line (-6, -10) (-6, 10); line (-2, -5) (-2, 5) thick
  line (2, -10) (2, 10); line (6, -5) (6, 5) thick
  text "$label" at (0, -17) small
  a = dot 0.75 at (-20, 0); b = dot 0.75 at (20, 0)
def lamp $label:
  line (-20, 0) (-7, 0); line (7, 0) (20, 0)
  circle 7
  line (-5, -5) (5, 5); line (-5, 5) (5, -5)
  text "$label" at (0, -14) small
  a = dot 0.75 at (-20, 0); b = dot 0.75 at (20, 0)
def switch $label:
  line (-20, 0) (-8, 0); line (8, 0) (20, 0)
  line (-8, 0) (7, -8)
  circle 1.5 at (-8, 0); circle 1.5 at (8, 0)
  text "$label" at (0, -15) small
  a = dot 0.75 at (-20, 0); b = dot 0.75 at (20, 0)
def ammeter $label:
  line (-20, 0) (-8, 0); line (8, 0) (20, 0)
  circle 8 "A"
  text "$label" at (0, -15) small
  a = dot 0.75 at (-20, 0); b = dot 0.75 at (20, 0)
def voltmeter $label:
  line (-20, 0) (-8, 0); line (8, 0) (20, 0)
  circle 8 "V"
  text "$label" at (0, -15) small
  a = dot 0.75 at (-20, 0); b = dot 0.75 at (20, 0)
def diode $label:
  line (-20, 0) (-6, 0); line (6, 0) (20, 0)
  poly (-6, -6) (-6, 6) (6, 0) fill
  line (6, -6) (6, 6)
  text "$label" at (0, -13) small
  a = dot 0.75 at (-20, 0); b = dot 0.75 at (20, 0)
def ground:
  line (0, -10) (0, 0); line (-10, 0) (10, 0); line (-6, 4) (6, 4); line (-2, 8) (2, 8)
  a = dot 0.75 at (0, -10)
def corner: dot 0.6
def junction: dot 2.5
`;

const BIOLOGY = `
def _mito: ellipse 9 5 orange fill; path "M -6 0 L -4 -3 L -2 3 L 0 -3 L 2 3 L 4 -3 L 6 0" orange thin
def mitochondrion $label:
  ellipse 18 9 orange fill
  path "M -13 0 L -10 -5 L -6 5 L -2 -5 L 2 5 L 6 -5 L 10 5 L 13 0" orange thin
  text "$label" at (0, 16) small
def nucleus $label:
  circle 16 "$label" purple fill
  dot 4 purple at (6, 7)
def cell $label:
  membrane = ellipse 62 40 green fill
  nucleus = nucleus ""
  er = curve (16, -14) (24, -20) (32, -14) (40, -18) purple thin
  curve (18, -6) (26, -12) (34, -6) (42, -10) purple thin
  m1 = _mito at (-36, -12)
  m2 = _mito at (-30, 16)
  m3 = _mito at (32, 18)
  dot 1.2 at (20, -21); dot 1.2 at (28, -21); dot 1.2 at (36, -20)
  text "$label" at (0, 50)
def membrane $label:
  repeat $i 0..9:
    circle 2.5 at ({$i * 7 - 31.5}, -9) orange fill
    circle 2.5 at ({$i * 7 - 31.5}, 9) orange fill
  path "M -32.5 -6 V -1 M -30.5 -6 V -1 M -25.5 -6 V -1 M -23.5 -6 V -1 M -18.5 -6 V -1 M -16.5 -6 V -1 M -11.5 -6 V -1 M -9.5 -6 V -1 M -4.5 -6 V -1 M -2.5 -6 V -1 M 2.5 -6 V -1 M 4.5 -6 V -1 M 9.5 -6 V -1 M 11.5 -6 V -1 M 16.5 -6 V -1 M 18.5 -6 V -1 M 23.5 -6 V -1 M 25.5 -6 V -1 M 30.5 -6 V -1 M 32.5 -6 V -1" thin
  path "M -32.5 6 V 1 M -30.5 6 V 1 M -25.5 6 V 1 M -23.5 6 V 1 M -18.5 6 V 1 M -16.5 6 V 1 M -11.5 6 V 1 M -9.5 6 V 1 M -4.5 6 V 1 M -2.5 6 V 1 M 2.5 6 V 1 M 4.5 6 V 1 M 9.5 6 V 1 M 11.5 6 V 1 M 16.5 6 V 1 M 18.5 6 V 1 M 23.5 6 V 1 M 25.5 6 V 1 M 30.5 6 V 1 M 32.5 6 V 1" thin
  text "$label" at (0, 20) small
def neuron $label:
  line (-48, -6) (-60, -16) (-68, -14); line (-60, -16) (-62, -26)
  line (-49, 5) (-62, 14) (-70, 12); line (-44, 9) (-48, 22)
  line (-40, -10) (-38, -24)
  body = circle 10 purple fill at (-40, 0)
  dot 3 purple at (-40, 0)
  axon = line (-30, 0) (42, 0)
  repeat $i 0..3: rect 12 6 orange fill at ({$i * 16 - 16}, 0)
  line (42, 0) (52, -9); line (42, 0) (54, 0); line (42, 0) (52, 9)
  dot 2 at (52, -9); dot 2 at (54, 0); dot 2 at (52, 9)
  text "$label" at (0, 16) small
def dna $label:
  curve (-50, 0) (-43.75, 7.1) (-37.5, 10) (-31.25, 7.1) (-25, 0) (-18.75, -7.1) (-12.5, -10) (-6.25, -7.1) (0, 0) (6.25, 7.1) (12.5, 10) (18.75, 7.1) (25, 0) (31.25, -7.1) (37.5, -10) (43.75, -7.1) (50, 0) blue thick
  curve (-50, 0) (-43.75, -7.1) (-37.5, -10) (-31.25, -7.1) (-25, 0) (-18.75, 7.1) (-12.5, 10) (-6.25, 7.1) (0, 0) (6.25, -7.1) (12.5, -10) (18.75, -7.1) (25, 0) (31.25, 7.1) (37.5, 10) (43.75, 7.1) (50, 0) purple thick
  repeat $i 0..9:
    line ({$i * 10 - 45}, {10 * sin(($i * 10 - 45) * 7.2)}) ({$i * 10 - 45}, 0) orange
    line ({$i * 10 - 45}, 0) ({$i * 10 - 45}, {-10 * sin(($i * 10 - 45) * 7.2)}) green
  text "$label" at (0, 20) small
def _x: line (-3, -4) (3, 4) purple thick; line (-3, 4) (3, -4) purple thick
def interphase $label:
  circle 24 green
  circle 11 purple dashed fill
  path "M -6 -2 Q -3 -6 0 -2 Q 3 2 6 -2 M -5 4 Q -1 1 2 5" purple thin
  text "$label" at (0, 32) small
def prophase $label:
  circle 24 green
  circle 13 purple dashed
  _x at (-5, -3); _x at (5, 4)
  dot 2 at (-18, 0); dot 2 at (18, 0)
  text "$label" at (0, 32) small
def metaphase $label:
  circle 24 green
  repeat $k -1..1:
    line (-18, 0) (-2, {$k * 11}) gray thin
    line (18, 0) (2, {$k * 11}) gray thin
    _x at (0, {$k * 11})
  dot 2 at (-18, 0); dot 2 at (18, 0)
  text "$label" at (0, 32) small
def anaphase $label:
  ellipse 28 22 green
  repeat $k -1..1:
    line (-22, 0) (-11, {$k * 10}) gray thin
    line (22, 0) (11, {$k * 10}) gray thin
    line (-6, {$k * 10 - 3}) (-11, {$k * 10}) (-6, {$k * 10 + 3}) purple thick
    line (6, {$k * 10 - 3}) (11, {$k * 10}) (6, {$k * 10 + 3}) purple thick
  dot 2 at (-22, 0); dot 2 at (22, 0)
  text "$label" at (0, 30) small
def telophase $label:
  path "M 0 -12 C -10 -26 -42 -22 -42 0 C -42 22 -10 26 0 12 C 10 26 42 22 42 0 C 42 -22 10 -26 0 -12 Z" green
  circle 9 purple dashed fill at (-22, 0)
  circle 9 purple dashed fill at (22, 0)
  text "$label" at (0, 32) small
def producer $label: rect "$label" round green fill
def consumer $label: rect "$label" round orange fill
def decomposer $label: rect "$label" round gray fill dashed
`;

/** The libraries by name. */
export const LIBRARIES: Readonly<Record<string, string>> = {
  systems: SYSTEMS,
  chemistry: CHEMISTRY,
  circuits: CIRCUITS,
  biology: BIOLOGY,
};

/** A library's text, or undefined when there is none by that name. */
export function libraryText(name: string): string | undefined {
  return Object.hasOwn(LIBRARIES, name) ? LIBRARIES[name] : undefined;
}
