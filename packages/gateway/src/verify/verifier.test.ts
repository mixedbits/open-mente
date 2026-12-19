import { afterAll, describe, expect, it } from "vitest";
import { Verifier, VerifierError } from "./verifier.ts";

// One shared checker: its program starts in well under a second, and each job runs in a fresh instance.
const v = new Verifier();
afterAll(() => v.close());

type Check = { ok: boolean; reason: string | null };
type Grade = { correct: boolean; parsed: string | null; feedback: string | null; unreadable?: boolean };
type Run = { passed: number; total: number; error?: string; failures?: { test: string; error: string }[] };

describe("verifier (Python + SymPy under wasmtime)", { timeout: 180_000 }, () => {
  it("verifies stated answers against an independent computation", async () => {
    expect(await v.call<Check>("om_check", ["numeric", "integrate(x**2, (x, 0, 3))", "9", [], 1e-9, 1e-9])).toMatchObject({ ok: true });
    expect(await v.call<Check>("om_check", ["numeric", "Rational(1, 3) + Rational(1, 6)", "0.5", [], 1e-9, 1e-9])).toMatchObject({ ok: true });
    const wrong = await v.call<Check>("om_check", ["numeric", "integrate(x**2, (x, 0, 3))", "27", [], 1e-9, 1e-9]);
    expect(wrong.ok).toBe(false);
    expect(wrong.reason).toMatch(/!= computed 9/);
    expect(await v.call<Check>("om_check", ["expression", "diff(sin(x)*x, x)", "x cos(x) + sin(x)", ["x"], 1e-9, 1e-9])).toMatchObject({ ok: true });
    expect(await v.call<Check>("om_check", ["expression", "Matrix([[2,0],[0,3]]).eigenvals()", "x", ["x"], 1e-9, 1e-9])).toMatchObject({ ok: false });
    expect((await v.call<Check>("om_check", ["numeric", "nonsense(", "1", [], 1e-9, 1e-9])).reason).toMatch(/check didn't run/);
  });

  it("checks an answer written with its unit by its number, and by its unit when the check gives one (MU1)", async () => {
    const check = (code: string, stated: string, vars: string[] = [], kind = "expression") => v.call<Check>("om_check", [kind, code, stated, vars, 1e-9, 1e-9]);
    // As a lesson writer states them, against a check that computes the bare number.
    for (const [code, stated] of [
      ["Rational(1, 2)*5*8", "20 cm^2"], ["Rational(1, 2)*5*8", "20 cm²"], ["Rational(1, 2)*5*8", "20cm^2"], ["Rational(1, 2)*5*8", "20 square cm"],
      ["Rational(1, 2)*5*8", "20 square units"], ["Rational(1, 2)*5*8", "20 units^2"], ["4*3", "12 m"], ["4*3", "12 meters"], ["180 - 90 - 45", "45°"],
      ["180 - 90 - 45", "45 degrees"], ["deg(pi/4)", "45°"], ["Rational(7, 2)", "3.5 kg"], ["2*3*4", "24 cm³"], ["2*3*4", "24 cubic feet"],
      ["5*sqrt(2)", "5√2 cm"], ["4*pi", "4π cm²"], ["Rational(25, 2)", "$12.50"], ["90/1.5", "60 km/h"], ["9.8", "9.8 m/s^2"], ["15", "15 min"],
      ["30", "30 dollars per hour"],
    ]) expect(await check(code!, stated!), stated).toMatchObject({ ok: true });
    // A bare-number check proves the number only: the unit isn't judged either way.
    for (const stated of ["20 cm^2", "20 m^2", "20"]) expect(await check("4*5", stated, [], "numeric"), stated).toMatchObject({ ok: true });
    // A percentage or an angle in degrees: the number as written, or as a fraction or in radians.
    for (const [code, stated] of [["25", "25%"], ["Rational(1, 4)", "25%"], ["0.25", "25 percent"], ["45", "45°"], ["pi/4", "45°"], ["atan(1)", "45 degrees"]]) {
      expect(await check(code!, stated!), `${stated} for ${code}`).toMatchObject({ ok: true });
    }
    for (const [code, stated] of [["Rational(1, 3)", "25%"], ["pi/3", "45°"]]) expect((await check(code!, stated!)).reason, stated).toMatch(/!= computed/);
    // A wrong number is still wrong, and said so as before (the lesson drops it on that reason).
    expect((await check("Rational(1, 2)*5*8", "40 cm^2")).reason).toMatch(/^stated answer 40 cm\^2 != computed 20$/);
    // When the check computes with units, the unit must agree too: 20 cm is no area.
    for (const stated of ["20 cm^2", "20 cm²", "20 square centimeters"]) expect(await check("Rational(1, 2)*5*8*cm**2", stated), stated).toMatchObject({ ok: true });
    expect(await check("20*centimeter**2", "20 cm^2")).toMatchObject({ ok: true });
    expect(await check("20*cm**2", "20 cm^2", [], "numeric")).toMatchObject({ ok: true });
    expect(await check("9.8*m/s**2", "9.8 m/s^2")).toMatchObject({ ok: true });
    for (const stated of ["20 cm", "20 m^2", "20 mm²", "40 cm^2"]) expect((await check("Rational(1, 2)*5*8*cm**2", stated)).reason, stated).toMatch(/!= computed/);
    // Algebra stays algebra: a unit's letters are never a variable's or a letter the check uses.
    expect(await check("2*x", "2x", ["x"])).toMatchObject({ ok: true });
    expect(await check("3*a*b", "3ab", ["a", "b"])).toMatchObject({ ok: true });
    expect(await check("x**2", "x^2", ["x"])).toMatchObject({ ok: true });
    expect(await check("3*m", "3m", ["m"])).toMatchObject({ ok: true });
    expect(await check("3*m", "3", ["m"])).toMatchObject({ ok: false });
    expect(await check("2*s + 1", "2s + 1", ["s"])).toMatchObject({ ok: true });
    for (const [code, stated, vars] of [
      ["2*m*g", "2mg", ["m", "g"]], ["2*m*g", "2mg", []], ["2*c*m", "2cm", ["c", "m"]], ["3*k*m", "3km", ["k", "m"]], ["4*f*t", "4ft", ["f", "t"]],
      ["m*g/2", "½ mg", ["m", "g"]], ["m*g/2", "½ mg", []],
    ] as const) expect(await check(code, stated, [...vars]), `${stated} for ${code}`).toMatchObject({ ok: true });
    expect((await check("2*m*g", "2 mg", ["m", "g"])).ok).toBe(true);
    expect((await check("2*m*g", "2", ["m", "g"])).ok).toBe(false);
    expect(await check("2*x", "2 cm", ["x"])).toMatchObject({ ok: false });
    expect(await check("12", "12 x")).toMatchObject({ ok: false });
    expect(await check("12", "12 furlongs")).toMatchObject({ ok: false });
    // Units only from the list, and a rate only per a unit of time.
    for (const stated of ["20 cm/cm/cm", "20 m per m", "20 square cm^3", "20 h/m"]) expect((await check("20", stated)).ok, stated).toBe(false);
    // Named before it, as a learner may write it: the right-hand side is the answer.
    expect(await check("solve(2*x - 10, x)", "x = 5", ["x"])).toMatchObject({ ok: true });
    expect((await check("solve(2*x - 10, x)", "x = 12", ["x"])).reason).toMatch(/!= computed/);
    expect(await check("solve(2*x - 10, x)", "5", ["x"])).toMatchObject({ ok: true });
    // Hostile answers stay data: no unit makes code of them, and a long one is refused at once.
    for (const hostile of ["__import__('os') cm", "__import__('os').system('true') m", "().__class__.__mro__ m", "$__import__('os')", "eval('1') kg", `1${" ".repeat(5000)}cm`, `${"9".repeat(3000)} cm`]) {
      const t0 = Date.now();
      expect((await check("1", hostile)).ok, hostile).toBe(false);
      expect(Date.now() - t0).toBeLessThan(2000);
    }
  });

  it("grades an answer with a unit when the expected answer has one: the number, and the unit when one is written (MU1)", async () => {
    const g = (resp: string, exp: string, check: string | null, vars: string[] = []) => v.call<Grade>("om_grade", ["numeric", resp, exp, vars, 1e-6, 1e-9, check]);
    // A bare-number check: no unit, the number is compared; a unit written must be the expected one, however written.
    for (const resp of ["20 cm^2", "20 cm²", "20", "20 square cm", "20 sq cm"]) expect(await g(resp, "20 cm^2", "4*5"), resp).toMatchObject({ correct: true });
    for (const resp of ["21 cm^2", "21", "20 cm", "20 m^2", "20 kg", "20 s", "20 %", "20°", "$20"]) expect(await g(resp, "20 cm^2", "4*5"), resp).toMatchObject({ correct: false });
    expect(await g("20 cm^2", "20 cm^2", null)).toMatchObject({ correct: true });
    expect(await g("20 kg", "20 cm^2", null)).toMatchObject({ correct: false });
    // A check with units: a wrong one is wrong, a bare number still right.
    for (const resp of ["20 cm^2", "20 cm²", "20"]) expect(await g(resp, "20 cm^2", "4*5*cm**2"), resp).toMatchObject({ correct: true });
    for (const resp of ["20 cm", "20 m^2", "21 cm^2", "20 kg"]) expect(await g(resp, "20 cm^2", "4*5*cm**2"), resp).toMatchObject({ correct: false });
    // A percentage or an angle in degrees, against what the check computed.
    for (const resp of ["50%", "50", "0.5", "1/2"]) expect(await g(resp, "50%", "Rational(1, 2)"), resp).toMatchObject({ correct: true });
    for (const resp of ["50%", "50"]) expect(await g(resp, "50%", "50"), resp).toMatchObject({ correct: true });
    for (const resp of ["40%", "0.4", "50 kg"]) expect(await g(resp, "50%", "Rational(1, 2)"), resp).toMatchObject({ correct: false });
    // A stated answer whose % was misread when it was checked ("0.25%" for 1/4): the check decides.
    expect(await g("25%", "0.25%", "Rational(1, 4)")).toMatchObject({ correct: true });
    for (const resp of ["45°", "45", "pi/4", "45 degrees"]) expect(await g(resp, "45°", "pi/4"), resp).toMatchObject({ correct: true });
    for (const resp of ["pi/3", "45 rad", "45 cm"]) expect(await g(resp, "45°", "pi/4"), resp).toMatchObject({ correct: false });
    // Written with the % or ° sign, only the scaled reading counts; without a unit, either.
    for (const resp of ["0.5%", "0.5 percent"]) expect(await g(resp, "50%", "Rational(1, 2)"), resp).toMatchObject({ correct: false });
    expect(await g("0.5%", "50%", "50")).toMatchObject({ correct: false });
    for (const resp of ["45°", "45"]) expect(await g(resp, "45°", "45"), resp).toMatchObject({ correct: true });
    const near = (resp: string) => v.call<Grade>("om_grade", ["numeric", resp, "45°", [], 1e-3, 1e-9, "pi/4"]);
    expect(await near("0.785")).toMatchObject({ correct: true });
    for (const resp of ["0.785°", "0.785 degrees"]) expect(await near(resp), resp).toMatchObject({ correct: false });
    // Algebra stays algebra.
    expect(await g("2gm", "2mg", "2*m*g", ["m", "g"])).toMatchObject({ correct: true });
    expect(await g("2", "2mg", "2*m*g", ["m", "g"])).toMatchObject({ correct: false });
    expect(await g("2gm", "2mg", "2*m*g")).toMatchObject({ correct: false, unreadable: true });
    expect(await g("five cm", "20 cm^2", "4*5")).toMatchObject({ unreadable: true });
  });

  it("runs an item's check while grading only for an answer with a unit, bounded like any call (MU1)", async () => {
    const heavy = "factorint(2**512 + 1)";
    const t0 = Date.now();
    expect(await v.call<Grade>("om_grade", ["numeric", "20", "20", [], 1e-6, 1e-9, heavy])).toMatchObject({ correct: true });
    expect(Date.now() - t0).toBeLessThan(1000);
    await expect(v.call<Grade>("om_grade", ["numeric", "20 cm^2", "20 cm^2", [], 1e-6, 1e-9, heavy], 2_000)).rejects.toMatchObject({ kind: "timeout" });
    expect(await v.call<Grade>("om_grade", ["numeric", "20", "20 cm^2", [], 1e-6, 1e-9, "4*5"])).toMatchObject({ correct: true });
  });

  it("grades learner-style input", async () => {
    const g = (kind: string, resp: string, exp: string, vars: string[] = []) => v.call<Grade>("om_grade", [kind, resp, exp, vars, 1e-6, 1e-9]);
    expect((await g("numeric", "3/4", "0.75")).correct).toBe(true);
    expect((await g("numeric", "2^3", "8")).correct).toBe(true);
    expect((await g("numeric", "pi/2", "1.5707963267949")).correct).toBe(true);
    expect((await g("numeric", "0.7", "0.75")).correct).toBe(false);
    expect((await g("expression", "2x cos(x^2)", "2*x*cos(x**2)", ["x"])).correct).toBe(true);
    expect((await g("expression", "(x+1)^2", "x^2 + 2x + 1", ["x"])).correct).toBe(true);
    expect((await g("expression", "x^2 + 1", "x^2 + 2x + 1", ["x"])).correct).toBe(false);
    expect((await g("expression", "[[1,2],[3,4]]", "[[1, 2], [3, 4]]")).correct).toBe(true);
    // An answer written with its name before it, as "the form y = mx + b" asks: the right-hand side is the answer.
    for (const named of ["y = 12x - 16", "y=12x−16", "f(x) = 12x - 16", "y' = 12x - 16", "dy/dx = 12x - 16", " y = 12*x - 16 ", "y^′=12x-16", "f^′(x)=12x-16", "(d y)/(d x)=12x-16", "f''(x) = 12x - 16", "y =\n12x - 16"]) expect(await g("expression", named, "12*x - 16", ["x"])).toMatchObject({ correct: true });
    expect(await g("expression", "y = 12x + 16", "12*x - 16", ["x"])).toMatchObject({ correct: false, parsed: "12*x + 16" });
    expect((await g("numeric", "x = 5", "5")).correct).toBe(true);
    // Not when the name is one of the answer's own variables, or there is more than one "=": still unreadable.
    // The dependent variable may be listed among the item's variables: it is still only a name here.
    expect((await g("expression", "y = 2x", "2*x", ["x", "y"])).correct).toBe(true);
    // A long run of spaces is read (or refused) at once.
    const t0 = Date.now();
    expect((await g("expression", `y${" ".repeat(19990)}x`, "12*x - 16", ["x"])).feedback).toMatch(/couldn't read/);
    expect(Date.now() - t0).toBeLessThan(2000);
    // Written as on paper.
    expect((await g("numeric", "√2", "sqrt(2)")).correct).toBe(true);
    expect((await g("numeric", "2½", "5/2")).correct).toBe(false);
    expect((await g("expression", "x²", "x**2", ["x"])).correct).toBe(true);
    // Read as something it can't mean: not counted, written again (CK8).
    for (const unread of ["sqrt2", "five", "5 cm", "3,5", "idk"]) expect(await g("numeric", unread, "1/2"), unread).toMatchObject({ unreadable: true });
    expect(await g("expression", "2xcos(x^2)", "2*x*cos(x**2)", ["x"])).toMatchObject({ unreadable: true });
    // A wrong answer is still wrong.
    expect(await g("numeric", "0.7", "1/2")).toMatchObject({ correct: false });
    expect((await g("numeric", "0.7", "1/2")).unreadable).toBeUndefined();
    for (const no of ["x = 12x - 16", "y = 12x = 16", "= 3", "y = "]) expect((await g("expression", no, "12*x - 16", ["x"])).feedback).toMatch(/couldn't read/);
    for (const no of ["y == 12x - 16", "y <= 12x - 16", "y != 12x - 16", "y := 12x - 16"]) expect((await g("expression", no, "12*x - 16", ["x"])).correct).toBe(false);
    // What the visual math editor sends (apps/web/src/mathAnswer.ts), read by the same checker.
    expect((await g("numeric", "(3)/(4)", "0.75")).correct).toBe(true);
    expect((await g("numeric", "2sqrt(2)", "2*sqrt(2)")).correct).toBe(true);
    expect((await g("numeric", "(pi)/(2)", "pi/2")).correct).toBe(true);
    expect((await g("numeric", "-(1)/(2)", "-0.5")).correct).toBe(true);
    expect((await g("numeric", "(8)^(1/(3))", "2")).correct).toBe(true);
    expect((await g("expression", "2x cos (x^2)", "2*x*cos(x**2)", ["x"])).correct).toBe(true);
    expect((await g("expression", "e^(2x)sin x", "exp(2*x)*sin(x)", ["x"])).correct).toBe(true);
    expect((await g("expression", "(x+1)^(1/(3))", "(x+1)**(1/3)", ["x"])).correct).toBe(true);
    expect((await g("expression", "Abs(x-1)", "Abs(x-1)", ["x"])).correct).toBe(true);
    expect((await g("expression", "arctan (x)", "atan(x)", ["x"])).correct).toBe(true);
    expect((await g("expression", "ln (x)", "log(x)", ["x"])).correct).toBe(true);
    expect((await g("expression", "[[1,2],[3,(1)/(2)]]", "[[1, 2], [3, 1/2]]")).correct).toBe(true);
    expect((await g("numeric", "(2+(1)/(3))", "7/3")).correct).toBe(true);
    expect((await g("numeric", "log(8, 2)", "3")).correct).toBe(true);
    expect((await g("expression", "(sin(x))^(2)", "sin(x)**2", ["x"])).correct).toBe(true);
    expect((await g("expression", "asin(x)", "asin(x)", ["x"])).correct).toBe(true);
    expect((await g("numeric", "±2", "2")).correct).toBe(false);
    const bad = await g("numeric", "3 +* 4", "7");
    expect(bad).toMatchObject({ correct: false });
    expect(bad.feedback).toMatch(/couldn't read/);
  });

  it("reads the solutions of an equation written one by one as the set of their values (MU2)", async () => {
    const g = (resp: string, exp: string, vars: string[] = ["x"]) => v.call<Grade>("om_grade", ["expression", resp, exp, vars, 1e-9, 1e-9]);
    const check = (code: string, stated: string, vars: string[] = ["x"]) => v.call<Check>("om_check", ["expression", code, stated, vars, 1e-9, 1e-9]);
    const written = ["x = 2, x = 3", "x = 3, x = 2", "x = 2 or x = 3", "x=2 and x=3", "x = 2; x = 3", "x ∈ {2, 3}", "x in {3, 2}", "x = 2, 3", "x = {2, 3}", "x_1 = 2, x_2 = 3", "x1 = 2, x2 = 3", "x = 2 ∨ x = 3", "x = 2,\nx = 3", "2, 3", "{2, 3}", "[3, 2]"];
    // A worked example's or an item's stated answer, against the check that solves the equation.
    for (const stated of written) expect(await check("solve(x**2 - 5*x + 6, x)", stated), stated).toMatchObject({ ok: true });
    for (const stated of ["x = 2, x = 4", "x = 2 or x = 3 or x = 4", "x = 2, x = 3, x = 5"]) expect((await check("solve(x**2 - 5*x + 6, x)", stated)).reason, stated).toMatch(/!= computed/);
    expect((await check("solve(x**2 - 5*x + 6, x)", "x = 2")).ok).toBe(false);
    // A learner's answer, against an expected set however it was stated.
    for (const expected of ["2, 3", "{2, 3}", "[2, 3]", "x = 2, x = 3", "x = 2 or x = 3"]) {
      for (const resp of written) expect(await g(resp, expected), `${resp} for ${expected}`).toMatchObject({ correct: true });
    }
    expect(await g("x = 2, x = 3", "2, 3")).toMatchObject({ correct: true, parsed: "(2, 3)" });
    expect(await g("x = 1/2 or x = -sqrt(2)", "-sqrt(2), 1/2")).toMatchObject({ correct: true });
    // One solution of two, a wrong one, or one too many is wrong (and read: it is counted).
    for (const resp of ["x = 2", "2", "x = 2, x = 4", "x = 2, x = 3, x = 4", "x = 2 or x = -3", "x ∈ {2}", "x ∈ {2, 3, 4}"]) {
      const r = await g(resp, "2, 3");
      expect(r, resp).toMatchObject({ correct: false });
      expect(r.unreadable, resp).toBeUndefined();
    }
    // The same solution written twice is one solution: a double root, or a repeat.
    expect(await g("x = 2, x = 2, x = 3", "2, 3")).toMatchObject({ correct: true });
    expect(await g("x = 2, x = 2", "2")).toMatchObject({ correct: true });
    expect(await check("solve(x**2 - 4*x + 4, x)", "x = 2 or x = 2")).toMatchObject({ ok: true });
    // Several solutions where one value is expected is a wrong answer, not an unreadable one.
    const several = await g("x = 2, x = 3", "2");
    expect(several).toMatchObject({ correct: false });
    expect(several.unreadable).toBeUndefined();
    // A comma for a decimal point is still asked for again.
    expect(await g("3,5", "7/2")).toMatchObject({ unreadable: true });
    // One value named is still its right-hand side, and an ordered answer stays ordered where it was.
    expect(await g("x = 5", "5")).toMatchObject({ correct: true });
    expect(await g("[[2, 3]]", "[[2, 3]]")).toMatchObject({ correct: true });
    expect(await g("[[3, 2]]", "[[2, 3]]")).toMatchObject({ correct: false });
    // Values for different variables (a system) are not a set of solutions: read as before, not as {2, 3}.
    for (const resp of ["x = 2, y = 3", "x = 2 and y = 3", "y = 3, x = 2"]) {
      expect(await g(resp, "2, 3", ["x", "y"]), resp).toMatchObject({ correct: false, unreadable: true });
      expect((await check("solve(x**2 - 5*x + 6, x)", resp)).ok, resp).toBe(false);
    }
    // Not an equation's solutions: the name again on the right, an inequality, a part with no value.
    for (const resp of ["x = 2, x = x + 1", "x = 2, x > 3", "x = 2, x =", "x = 2 or", ", x = 2", "x = 2,, x = 3", "x == 2, x == 3"]) {
      expect((await g(resp, "2, 3")).correct, resp).toBe(false);
    }
    // Hostile answers stay data: each part goes through the math-only parser, and long or nested ones are refused at once.
    const hostile = [
      "x = __import__('os').system('true'), x = 3",
      "x = 2 or x = ().__class__.__mro__",
      "x = eval('2'), x = 3",
      "x ∈ {__import__('os')}",
      "x = 2; import os",
      "x = 2 or exec('1')",
      `x ∈ ${"{".repeat(600)}2${"}".repeat(600)}`,
      `x = ${"(".repeat(900)}2${")".repeat(900)}, x = 3`,
      Array.from({ length: 150 }, (_, k) => `x=${k}`).join(","),
      Array.from({ length: 21 }, (_, k) => `x = ${k % 2 ? 2 : 3}`).join(", "),
      Array.from({ length: 5000 }, (_, k) => `x = ${k}`).join(" or "),
      `x = 2${" ".repeat(5000)}, x = 3`,
      `x = 2 ${"or ".repeat(600)}x = 3`,
    ];
    for (const text of hostile) {
      const t0 = Date.now();
      expect((await g(text, "2, 3")).correct, text.slice(0, 60)).toBe(false);
      expect((await check("solve(x**2 - 5*x + 6, x)", text)).ok, text.slice(0, 60)).toBe(false);
      expect(Date.now() - t0, text.slice(0, 60)).toBeLessThan(3000);
    }
  });

  it("holds an answer to the form the problem asks for: expanded, factored or simplified (MU2)", async () => {
    const g = (resp: string, exp: string, form: string | null, vars: string[] = ["x"]) => v.call<Grade>("om_grade", ["expression", resp, exp, vars, 1e-9, 1e-9, null, form]);
    const check = (code: string, stated: string, form: string | null, vars: string[] = ["x"]) => v.call<Check>("om_check", ["expression", code, stated, vars, 1e-9, 1e-9, form]);
    // Expand (x + 1)^2: equal isn't enough.
    for (const resp of ["x^2 + 2x + 1", "1 + 2x + x^2", "x*x + 2*x + 1", "x² + 2x + 1", "x^2 + x + x + 1", "y = x^2 + 2x + 1"]) expect(await g(resp, "x^2 + 2x + 1", "expanded"), resp).toMatchObject({ correct: true });
    for (const resp of ["(x+1)^2", "(x + 1)(x + 1)", "x(x + 2) + 1", "(x + 1)*x + x + 1"]) {
      const r = await g(resp, "x^2 + 2x + 1", "expanded");
      expect(r, resp).toMatchObject({ correct: false });
      expect(r.feedback, resp).toMatch(/isn't expanded/);
      expect(r.unreadable, resp).toBeUndefined();
    }
    // A wrong answer is wrong as before, whatever its form; an unreadable one is still asked for again.
    expect(await g("x^2 + 1", "x^2 + 2x + 1", "expanded")).toMatchObject({ correct: false, feedback: null, parsed: "x**2 + 1" });
    expect(await g("(x+2)^2", "x^2 + 2x + 1", "expanded")).toMatchObject({ correct: false, feedback: null });
    expect(await g("x^2 + 2x + 1 +", "x^2 + 2x + 1", "expanded")).toMatchObject({ unreadable: true });
    // With no form asked for, or one that isn't known, any equal answer is right, as before.
    for (const form of [null, "", "tidy", "__import__('os')"]) expect(await g("(x+1)^2", "x^2 + 2x + 1", form), String(form)).toMatchObject({ correct: true });
    expect(await v.call<Grade>("om_grade", ["expression", "(x+1)^2", "x^2 + 2x + 1", ["x"], 1e-9, 1e-9])).toMatchObject({ correct: true });
    // Several variables, a fraction's parts, and numbers (which have no form to judge).
    expect(await g("a^2 - b^2", "a^2 - b^2", "expanded", ["a", "b"])).toMatchObject({ correct: true });
    expect(await g("(a - b)(a + b)", "a^2 - b^2", "expanded", ["a", "b"])).toMatchObject({ correct: false });
    expect(await g("x/2 + 1/2", "(x + 1)/2", "expanded")).toMatchObject({ correct: true });
    // A number before a bracket: the same as the sum once read, so told from the answer as written.
    for (const resp of ["3x + 12", "12 + 3x", "3*x + 12", "y = 3x + 12"]) expect(await g(resp, "3x + 12", "expanded"), resp).toMatchObject({ correct: true });
    for (const resp of ["3(x + 4)", "(x + 4)*3", "3(x + 4) + 0", "2(x + 4) + x + 4", "y = 3(x + 4)", "(6x + 24)/2"]) expect((await g(resp, "3x + 12", "expanded")).feedback, resp).toMatch(/isn't expanded/);
    expect(await g("x^2 - 2x + 1", "x^2 - 2x + 1", "expanded")).toMatchObject({ correct: true });
    expect(await g("x^2 - (2x - 1)", "x^2 - 2x + 1", "expanded")).toMatchObject({ correct: false });
    expect(await v.call<Grade>("om_grade", ["numeric", "2*(3 + 4)", "14", [], 1e-9, 1e-9, null, "expanded"])).toMatchObject({ correct: true });

    // Factor x^2 - 5x + 6.
    for (const resp of ["(x - 2)(x - 3)", "(x-3)*(x-2)", "(2 - x)(3 - x)", "(3 - x)*(2 - x)", "-(2 - x)(x - 3)"]) expect(await g(resp, "(x - 2)(x - 3)", "factored"), resp).toMatchObject({ correct: true });
    for (const resp of ["x^2 - 5x + 6", "x(x - 5) + 6", "x^2 - 2x - 3x + 6", "(x - 2)*x - 3(x - 2)"]) {
      const r = await g(resp, "(x - 2)(x - 3)", "factored");
      expect(r, resp).toMatchObject({ correct: false });
      expect(r.feedback, resp).toMatch(/isn't factored/);
    }
    // Fully: a factor that factors again, or a number left in a bracket, isn't.
    for (const resp of ["x(x - 1)(x + 1)", "(x + 1)*x*(x - 1)", "x(1 - x)(-1 - x)"]) expect(await g(resp, "x(x - 1)(x + 1)", "factored"), resp).toMatchObject({ correct: true });
    for (const resp of ["x(x^2 - 1)", "(x^2 - x)(x + 1)", "x^3 - x"]) expect(await g(resp, "x(x - 1)(x + 1)", "factored"), resp).toMatchObject({ correct: false });
    expect(await g("2(x + 2)", "2(x + 2)", "factored")).toMatchObject({ correct: true });
    expect(await g("2x + 4", "2(x + 2)", "factored")).toMatchObject({ correct: false });
    expect(await g("(2x + 2)(x + 2)", "2(x + 1)(x + 2)", "factored")).toMatchObject({ correct: false });
    for (const resp of ["2(x + 1)(x + 2)", "(x + 2)*2*(x + 1)", "2(x + 1)^(1 + 0)(x + 2)"]) expect(await g(resp, "2(x + 1)(x + 2)", "factored"), resp).toMatchObject({ correct: true });
    expect(await g("6(2x + 3)", "6(2x + 3)", "factored")).toMatchObject({ correct: true });
    for (const resp of ["12x + 18", "2(6x + 9)", "3(4x + 6)", "(12x + 18)"]) expect(await g(resp, "6(2x + 3)", "factored"), resp).toMatchObject({ correct: false });
    // A square, a factor that doesn't factor over the rationals, fractions in a factor, several variables.
    expect(await g("(x + 1)^2", "(x + 1)^2", "factored")).toMatchObject({ correct: true });
    expect(await g("(x + 1)(x + 1)", "(x + 1)^2", "factored")).toMatchObject({ correct: true });
    expect(await g("(x^2 + 1)(x - 1)", "(x^2 + 1)(x - 1)", "factored")).toMatchObject({ correct: true });
    expect(await g("(x - 1/2)(x + 3)", "(x - 1/2)(x + 3)", "factored")).toMatchObject({ correct: true });
    expect(await g("(2x - 1)(x + 3)/2", "(x - 1/2)(x + 3)", "factored")).toMatchObject({ correct: true });
    expect(await g("(a - b)(a + b)", "(a - b)(a + b)", "factored", ["a", "b"])).toMatchObject({ correct: true });
    expect(await g("a^2 - b^2", "(a - b)(a + b)", "factored", ["a", "b"])).toMatchObject({ correct: false });
    expect(await g("3x(x + 2)", "3x(x + 2)", "factored")).toMatchObject({ correct: true });
    expect(await g("x(3x + 6)", "3x(x + 2)", "factored")).toMatchObject({ correct: false });

    // Simplify (x^2 - 1)/(x - 1): the problem's own expression isn't its answer.
    for (const resp of ["x + 1", "1 + x", "(2x + 2)/2"]) expect(await g(resp, "x + 1", "simplified"), resp).toMatchObject({ correct: true });
    for (const resp of ["(x^2 - 1)/(x - 1)", "(x^2 + 2x + 1)/(x + 1)", "(x^3 + 1)/(x^2 - x + 1)"]) {
      const r = await g(resp, "x + 1", "simplified");
      expect(r, resp).toMatchObject({ correct: false });
      expect(r.feedback, resp).toMatch(/isn't simplified/);
    }
    expect(await g("sin(x)^2 + cos(x)^2", "1", "simplified")).toMatchObject({ correct: false });
    expect(await g("1", "1", "simplified")).toMatchObject({ correct: true });
    expect(await g("sin(x)/cos(x)", "tan(x)", "simplified")).toMatchObject({ correct: false });
    // A simplified answer written the other usual way (multiplied out, or factored) is still simplified.
    expect(await g("x^2 + 2x + 1", "(x + 1)^2", "simplified")).toMatchObject({ correct: true });
    expect(await g("(x + 1)^2", "x^2 + 2x + 1", "simplified")).toMatchObject({ correct: true });
    expect(await g("x^2 + x", "x(x + 1)", "simplified")).toMatchObject({ correct: true });
    expect(await g("(x + 1)/(x - 1)", "(x + 1)/(x - 1)", "simplified")).toMatchObject({ correct: true });

    // A written item: its stated answer must be equal and in the form it asks for, or it is refused.
    expect(await check("expand((x + 1)**2)", "x^2 + 2x + 1", "expanded")).toMatchObject({ ok: true });
    expect((await check("expand((x + 1)**2)", "(x + 1)^2", "expanded")).reason).toMatch(/isn't expanded/);
    expect(await check("factor(x**2 - 5*x + 6)", "(x - 2)(x - 3)", "factored")).toMatchObject({ ok: true });
    expect((await check("factor(x**2 - 5*x + 6)", "x^2 - 5x + 6", "factored")).reason).toMatch(/isn't factored/);
    expect(await check("simplify((x**2 - 1)/(x - 1))", "x + 1", "simplified")).toMatchObject({ ok: true });
    expect(await check("expand(3*(x + 4))", "3x + 12", "expanded")).toMatchObject({ ok: true });
    expect((await check("expand(3*(x + 4))", "3(x + 4)", "expanded")).reason).toMatch(/isn't expanded/);
    expect(await check("factor(2*x + 4)", "2(x + 2)", "factored")).toMatchObject({ ok: true });
    expect((await check("factor(2*x + 4)", "2x + 4", "factored")).reason).toMatch(/isn't factored/);
    expect((await check("expand((x + 1)**2)", "x^2 + 2x + 2", "expanded")).reason).toMatch(/!= computed/);
    expect(await check("expand((x + 1)**2)", "(x + 1)^2", null)).toMatchObject({ ok: true });
    // An answer held to a form is read by the same math-only parser, the second (unevaluated) read too.
    for (const hostile of ["__import__('os').getcwd()", "(x+1)^2 if True else __import__('os')", "expand('__import__(\"os\")')", "().__class__.__mro__", "x^2 + 2x + 1; import os"]) {
      for (const form of ["expanded", "factored", "simplified"]) expect(await g(hostile, "x^2 + 2x + 1", form), hostile).toMatchObject({ correct: false, unreadable: true });
    }
    // A form is a word from a short list, never read as math or code.
    for (const form of ["expand", "EXPANDED", "expanded; import os", "sp.expand", ["expanded"], { expanded: true }, 1]) {
      expect(await v.call<Grade>("om_grade", ["expression", "(x+1)^2", "x^2 + 2x + 1", ["x"], 1e-9, 1e-9, null, form]), JSON.stringify(form)).toMatchObject({ correct: true });
      expect(await v.call<Check>("om_check", ["expression", "expand((x + 1)**2)", "(x + 1)^2", ["x"], 1e-9, 1e-9, form]), JSON.stringify(form)).toMatchObject({ ok: true });
    }
  });

  it("runs learner code against tests", async () => {
    const tests = "assert add(1, 2) == 3\nassert add(-1, 1) == 0\nassert add(2, 2) == 4";
    expect(await v.call<Run>("om_run_code", ["def add(a, b):\n    return a + b", tests])).toMatchObject({ passed: 3, total: 3 });
    const partial = await v.call<Run>("om_run_code", ["def add(a, b):\n    return a - b if a == 2 else a + b", tests]);
    expect(partial).toMatchObject({ passed: 2, total: 3 });
    expect((await v.call<Run>("om_run_code", ["def add(a, b) return", tests])).error).toMatch(/SyntaxError/);
  });

  it("has the parts of SymPy kept on purpose, and a part left out fails plainly (the build trims the library)", async () => {
    // sympy.stats, for statistics in checks (PS1): a normal probability, an expected value, t and chi-square tails.
    const stats = [
      "from sympy import Rational, Eq",
      "from sympy.stats import Normal, StudentT, ChiSquared, Binomial, P, E, variance, cdf",
      "z = Normal('Z', 0, 1)",
      "n = Normal('N', 10, 2)",
      "tail = float(P(z > 1.96).evalf())",
      "t95 = float(cdf(StudentT('T', 10))(2.228).evalf())",
      "chi = float(P(ChiSquared('C', 3) > 7.815).evalf())",
      "b5 = P(Eq(Binomial('B', 10, Rational(1, 2)), 5))",
    ].join("\n");
    const statsTests = "assert abs(tail - 0.025) < 1e-3\nassert E(n) == 10 and variance(n) == 4\nassert abs(t95 - 0.975) < 1e-3\nassert abs(chi - 0.05) < 1e-3\nassert b5 == Rational(63, 256)";
    expect(await v.call<Run>("om_run_code", [stats, statsTests], 60_000)).toMatchObject({ passed: 5, total: 5 });
    // sympy.physics.units, which the science checks use.
    const units = "from sympy.physics.units import convert_to, kilometer, hour, meter, second, atmosphere, pascal";
    const unitsTests = "assert convert_to(36*kilometer/hour, meter/second) == 10*meter/second\nassert convert_to(atmosphere, pascal) == 101325*pascal";
    expect(await v.call<Run>("om_run_code", [units, unitsTests])).toMatchObject({ passed: 2, total: 2 });
    // sympy.vector, for multivariable calculus: the gradient of x²y.
    const vector = "from sympy.vector import CoordSys3D, gradient\nR = CoordSys3D('R')\ng = gradient(R.x**2 * R.y)";
    expect(await v.call<Run>("om_run_code", [vector, "assert g == 2*R.x*R.y*R.i + R.x**2*R.j"])).toMatchObject({ passed: 1, total: 1 });
    expect((await v.call<Run>("om_run_code", ["import sympy.physics.mechanics", "assert True"])).error).toMatch(/ModuleNotFoundError/);
    expect((await v.call<Run>("om_run_code", ["import asyncio", "assert True"])).error).toMatch(/ModuleNotFoundError/);
  });

  it("proves statistics answers with sympy.stats's names in checks, as Prob and Expect beside E as Euler's number (PS1)", async () => {
    const check = (code: string, stated: string) => v.call<Check>("om_check", ["numeric", code, stated, [], 1e-3, 1e-4]);
    // A normal probability, an expected value, a two-sided t-test p-value.
    expect(await check("Prob(Normal('X', 100, 15) < 130)", "0.9772")).toMatchObject({ ok: true });
    expect(await check("Expect(Binomial('B', 20, Rational(3, 10)))", "6")).toMatchObject({ ok: true });
    expect(await check("2*(1 - cdf(StudentT('T', 14))(2.145))", "0.05")).toMatchObject({ ok: true });
    // And the rest of what a statistics course states: each example the writers are told (STATS_CHECK_RULE) is here.
    expect(await check("Prob(Normal('Z', 0, 1) > 1.96)", "0.025")).toMatchObject({ ok: true });
    expect(await check("variance(Binomial('B', 20, Rational(3, 10)))", "21/5")).toMatchObject({ ok: true });
    expect(await check("Prob(Eq(Binomial('B', 10, Rational(1, 2)), 5))", "63/256")).toMatchObject({ ok: true });
    expect(await check("Prob(Eq(Poisson('K', 3), 2))", "9*exp(-3)/2")).toMatchObject({ ok: true });
    expect(await check("Prob(Binomial('B', 10, Rational(1, 2)) <= 3)", "11/64")).toMatchObject({ ok: true });
    expect(await check("1 - cdf(ChiSquared('C', 3))(7.815)", "0.05")).toMatchObject({ ok: true });
    expect(await check("std(Uniform('U', 0, 12))", "2*sqrt(3)")).toMatchObject({ ok: true });
    expect(await check("quantile(Normal('Z', 0, 1))(0.975)", "1.96")).toMatchObject({ ok: true });
    // A wrong answer is refused; E is still Euler's number and P still a symbol.
    expect((await check("Prob(Normal('Z', 0, 1) > 1.96)", "0.05")).reason).toMatch(/!= computed/);
    expect(await check("E**2", "exp(2)")).toMatchObject({ ok: true });
    expect(await v.call<Check>("om_check", ["expression", "P*V", "P V", ["P", "V"], 1e-9, 1e-9])).toMatchObject({ ok: true });
    // Text given to them is read as math only, sampling has no library to run on, and answers can't use them.
    for (const code of ["Normal('Z', '__import__(\"os\").getcwd()', 1)", "Die('D', 'open(\"/python/os.py\").read()')"]) {
      expect((await check(code, "1")).reason, code).toMatch(/not a formula/);
    }
    expect((await check("cdf(Normal('Z', 0, 1))('__import__(\"os\")')", "1")).reason).toMatch(/SympifyError/);
    expect((await check("Prob(Normal('Z', 0, 1) > 1, numsamples=10)", "1")).reason).toMatch(/Failed to import scipy/);
    // A check is still Python (until CD1): through a function's globals it reaches what any SymPy function's reach,
    // and the instance is the wall: no home folder, no programs, nothing writable.
    const os = `Prob.__globals__["__builtins__"]["__import__"]("os")`;
    expect((await check(`${os}.listdir("/Users")`, "1")).reason).toMatch(/No such file or directory/);
    expect((await check(`${os}.system("ls")`, "1")).reason).toMatch(/has no attribute 'system'/);
    expect((await check(`Prob.__globals__["__builtins__"]["open"]("/python/x", "w")`, "1")).reason).toMatch(/not permitted/);
    for (const answer of ["Prob(1)", "Expect(2)", "variance(3)"]) {
      expect(await v.call<Grade>("om_grade", ["numeric", answer, "1", [], 1e-9, 1e-9]), answer).toMatchObject({ correct: false, unreadable: true });
    }
  });

  it("blocks access to the host JavaScript environment", async () => {
    const r = await v.call<Run>("om_run_code", ["import js", "assert True"]);
    expect(r.error).toMatch(/not available here|halted|ImportError/);
    const r2 = await v.call<Run>("om_run_code", ["import pyodide.ffi", "assert True"]);
    expect(r2.error).toMatch(/not available here|halted|ImportError/);
  });

  it("kills runaway code and recovers for the next job", async () => {
    await expect(v.call("om_run_code", ["while True: pass", "assert True"], 1500)).rejects.toBeInstanceOf(VerifierError);
    expect(await v.call<Run>("om_run_code", ["x = 1", "assert x == 1"])).toMatchObject({ passed: 1 });
  });
});
