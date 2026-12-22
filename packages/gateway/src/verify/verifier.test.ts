import { afterAll, describe, expect, it } from "vitest";
import { Verifier, VerifierError } from "./verifier.ts";

// One shared checker: its program starts in well under a second, and each job runs in a fresh instance.
const v = new Verifier();
afterAll(() => v.close());

type Check = { ok: boolean; reason: string | null };
type Grade = { correct: boolean; parsed: string | null; feedback: string | null; unreadable?: boolean };
type Run = { passed: number; total: number; error?: string; failures?: { test: string; error: string }[] };

describe("verifier (Python + SymPy under wasmtime)", { timeout: 180_000 }, () => {
  it("checks answers that are true or false, logic and inequalities (FX5)", async () => {
    const ok = async (check: string, answer: string, letters: string[] = []) => (await v.call<Check>("om_check", ["expression", check, answer, letters, 1e-9, 1e-9])).ok;
    // The three worked examples of a lesson on propositions, dropped as wrong though right.
    expect(await ok("Or(Not(Eq(2 + 3, 5)), Eq(1 + 1, 3))", "False")).toBe(true);
    expect(await ok("simplify_logic(Equivalent(A & (~A | B), A & B))", "True", ["A", "B"])).toBe(true);
    expect(await ok("isprime(40**2 + 40 + 41)", "False")).toBe(true);
    expect(await ok("isprime(7)", "False")).toBe(false);
    expect(await ok("isprime(7)", "1")).toBe(false);
    // Always true without being simplified; true only sometimes.
    expect(await ok("Equivalent(A & (~A | B), A & B)", "True", ["A", "B"])).toBe(true);
    expect(await ok("Implies(A, B)", "True", ["A", "B"])).toBe(false);
    // Logic by its truth table: the negation was taken as equal.
    expect(await ok("Implies(A, B)", "B | ~A", ["A", "B"])).toBe(true);
    expect(await ok("Implies(A, B)", "A & ~B", ["A", "B"])).toBe(false);
    for (const same of ["x > 2", "2 < x"]) expect(await ok("x > 2", same, ["x"])).toBe(true);
    for (const other of ["x >= 2", "x < 2", "x > 3", "x"]) expect(await ok("x > 2", other, ["x"])).toBe(false);
    expect(await ok("solve(x**2 - 4 > 0, x)", "(x < -2) | (x > 2)", ["x"])).toBe(true);
    expect(await ok("x + y < 2", "2*x + 2*y < 4", ["x", "y"])).toBe(true);
    expect(await ok("x + y < 2", "x + y > 2", ["x", "y"])).toBe(false);
    expect(await ok("Eq(y, 2*x)", "Eq(y, 3*x)", ["x", "y"])).toBe(false);

    const grade = (answer: string, right: string, letters: string[] = []) => v.call<Grade>("om_grade", ["expression", answer, right, letters, 1e-9, 1e-9]);
    for (const yes of ["False", "false", "F"]) expect(await grade(yes, "False")).toMatchObject({ correct: true });
    expect(await grade("True", "False")).toMatchObject({ correct: false, parsed: "True" });
    expect(await grade("maybe", "False")).toMatchObject({ correct: false, unreadable: true });
    expect(await grade("A & ~B", "B | ~A", ["A", "B"])).toMatchObject({ correct: false });
    // Stated by its letter, unless that is one of the problem's.
    for (const yes of ["T", "True", "true"]) expect(await grade(yes, "T")).toMatchObject({ correct: true });
    expect(await grade("2*T", "T", ["T"])).toMatchObject({ correct: false, parsed: "2*T" });
    // Not told apart, nor told to be the same: neither right nor wrong.
    for (const [answer, right, letters] of [
      ["Eq(log(y), x)", "Eq(y, exp(x))", ["x", "y"]], ["Eq((x-y)^2, 0)", "Eq(x, y)", ["x", "y"]], ["Eq(2^x, 2^y)", "Eq(x, y)", ["x", "y"]], ["Eq(abs(x), abs(y))", "Eq(x^2, y^2)", ["x", "y"]],
      ["Eq(1.41421356237x, y)", "Eq(sqrt(2)x, y)", ["x", "y"]], ["x^30 - 3x^7 + 1 > 0", "x^30 - 3x^7 + 2 > 0", ["x"]], ["Eq(x^8+x^3+1, 0)", "Eq(x^8+x^3+5, 0)", ["x"]], ["x^(x^x) > 5", "x^(x^x) > 6", ["x"]],
    ] as [string, string, string[]][]) expect([answer, await grade(answer, right, letters)]).toMatchObject([answer, { unreadable: true }]);
    for (const [answer, right] of [["Eq(y, 3x - 5)", "Eq(y, 3x + 5)"], ["Eq(x^2 + y^2, 4)", "Eq(x^2 + y^2, 9)"], ["Eq(1/(x*y), 0)", "Eq(y, x)"], ["Eq(y, x^2)", "Eq(x, y^2)"]] as [string, string][]) {
      expect([answer, await grade(answer, right, ["x", "y"])]).toMatchObject([answer, { correct: false, parsed: expect.any(String) }]);
    }
    // The same comparison turned around, multiplied through, or with decimals; an equation with a fraction or without.
    for (const [answer, right, letters] of [
      ["0 < sin(x)", "sin(x) > 0", ["x"]], ["1/2 <= sin(x)", "sin(x) >= 1/2", ["x"]], ["Eq(2*cos(x), 1)", "Eq(cos(x), 1/2)", ["x"]], ["0 < x*exp(x) - 1", "x*exp(x) > 1", ["x"]], ["n^2 > 2^n", "2^n < n^2", ["n"]],
      ["0.1x < 0.3", "x < 3", ["x"]], ["0.7x < 2.1", "x < 3", ["x"]], ["x > 1.414213562373", "x > sqrt(2)", ["x"]], ["Eq(x*y, 1)", "Eq(y, 1/x)", ["x", "y"]], ["Interval(a, b)", "Interval(a, b)", ["a", "b"]],
    ] as [string, string, string[]][]) expect([answer, (await grade(answer, right, letters)).correct]).toEqual([answer, true]);
    for (const [answer, right, letters] of [
      ["sin(x) < 0", "sin(x) > 0", ["x"]], ["Eq(x^2, -4)", "Eq(x^2, -1)", ["x"]], ["x > 1.4", "x > sqrt(2)", ["x"]], ["Eq(x*y, 2)", "Eq(y, 1/x)", ["x", "y"]], ["0.1x < 0.4", "x < 3", ["x"]],
    ] as [string, string, string[]][]) expect([answer, await grade(answer, right, letters)]).toMatchObject([answer, { correct: false }]);
  });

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
    const written = ["x = 2, x = 3", "x = 3, x = 2", "x = 2 or x = 3", "x=2 and x=3", "x = 2; x = 3", "x ∈ {2, 3}", "x in {3, 2}", "x = 2, 3", "x = {2, 3}", "x = 2 ∨ x = 3", "x = 2,\nx = 3", "2, 3", "{2, 3}", "[3, 2]"];
    // A worked example's or an item's stated answer, against the check that solves the equation.
    for (const stated of written) expect(await check("solve(x**2 - 5*x + 6, x)", stated), stated).toMatchObject({ ok: true });
    for (const stated of ["x = 2, x = 4", "x = 2 or x = 3 or x = 4", "x = 2, x = 3, x = 5"]) expect((await check("solve(x**2 - 5*x + 6, x)", stated)).reason, stated).toMatch(/!= computed/);
    expect((await check("solve(x**2 - 5*x + 6, x)", "x = 2")).ok).toBe(false);
    // A learner's answer, against an expected set however it was stated.
    for (const expected of ["2, 3", "{2, 3}", "[2, 3]", "x = 2, x = 3", "x = 2 or x = 3", "x ∈ {2, 3}"]) {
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
    // An item whose stated answer is one value written as a list (a double root, a set of one) can be answered:
    // the expected answer is read as the stated one was when it was proved.
    for (const stated of ["x = 2 or x = 2", "x = 2, x = 2", "x ∈ {2}", "[2]", "{2}", "2", "x = 2"]) {
      expect(await check("solve(x**2 - 4*x + 4, x)", stated), stated).toMatchObject({ ok: true });
      for (const resp of ["x = 2", "2", "x = 2, x = 2", "x = 2 or x = 2", "x ∈ {2}", "{2}", "[2]"]) expect(await g(resp, stated), `${resp} for ${stated}`).toMatchObject({ correct: true });
      for (const resp of ["x = 3", "3", "x = 3, x = 3", "x ∈ {3}"]) expect(await g(resp, stated), `${resp} for ${stated}`).toMatchObject({ correct: false });
    }
    // "2, 2" is the double root where a list was stated; where one number was, a comma is still taken for a decimal point's.
    for (const stated of ["x = 2 or x = 2", "x ∈ {2}", "[2]"]) expect(await g("2, 2", stated), stated).toMatchObject({ correct: true });
    expect(await g("2, 2", "2")).toMatchObject({ correct: false, unreadable: true });
    expect(await check("Rational(10, 2)", "x = 5, x = 5")).toMatchObject({ ok: true });
    // A value with a letter, expected however it was stated.
    for (const expected of ["x = a, x = a", "x ∈ {a}", "a", "x = a"]) {
      for (const resp of ["a", "x = a", "x = a, x = a", "x ∈ {a}"]) expect(await g(resp, expected, ["x", "a"]), `${resp} for ${expected}`).toMatchObject({ correct: true });
      expect(await g("x = -a", expected, ["x", "a"]), expected).toMatchObject({ correct: false });
    }
    // An expected answer written with its name is its right-hand side (it was proved that way), not an error.
    for (const resp of ["5", "x = 5"]) expect(await g(resp, "x = 5"), resp).toMatchObject({ correct: true });
    expect(await g("6", "x = 5")).toMatchObject({ correct: false });
    expect(await g("y = 2x + 1", "y = 2x + 1")).toMatchObject({ correct: true });
    expect(await g("2x + 1", "y = 2x + 1")).toMatchObject({ correct: true });
    expect(await g("y = 2x - 1", "y = 2x + 1")).toMatchObject({ correct: false });
    // What wasn't read before this is still not read (asked for again, not counted as a wrong attempt):
    // several values where one is expected, equations of something else, values with units, a comma for a decimal point.
    for (const [resp, expected] of [["x = 2, x = 3", "2"], ["x = 2 or x = 3", "5"], ["y = 2x + 1, y = 3x", "1"], ["x = 20 cm, x = 30 cm", "20 cm"], ["t = 2 s, t = 3 s", "2, 3"], ["3,5", "7/2"], ["x = 2,5", "5/2"]]) {
      expect(await g(resp!, expected!), `${resp} for ${expected}`).toMatchObject({ correct: false, unreadable: true });
    }
    // One value named is still its right-hand side, and an ordered answer stays ordered where it was.
    expect(await g("x = 5", "5")).toMatchObject({ correct: true });
    expect(await g("[[2, 3]]", "[[2, 3]]")).toMatchObject({ correct: true });
    expect(await g("[[3, 2]]", "[[2, 3]]")).toMatchObject({ correct: false });
    // Values for different variables (a system) are not a set of solutions: read as before, not as {2, 3}.
    for (const resp of ["x = 2, y = 3", "x = 2 and y = 3", "y = 3, x = 2"]) {
      expect(await g(resp, "2, 3", ["x", "y"]), resp).toMatchObject({ correct: false, unreadable: true });
      expect((await check("solve(x**2 - 5*x + 6, x)", resp)).ok, resp).toBe(false);
    }
    // Nor are numbered names: which value is x_1 matters, so they are not read as one unknown's solutions.
    for (const resp of ["x_1 = 2, x_2 = 3", "x_1 = 3, x_2 = 2", "x1 = 2, x2 = 3", "a_1 = 5, a_2 = 2", "x_1 = 2, x = 3"]) {
      expect(await g(resp, "2, 3"), resp).toMatchObject({ correct: false, unreadable: true });
      expect((await check("solve(x**2 - 5*x + 6, x)", resp)).reason, resp).toMatch(/doesn't parse/);
    }
    expect((await check("[2 + 3*1, 2 + 3*2]", "a_1 = 8, a_2 = 5", ["a"])).ok).toBe(false);
    // Not an equation's solutions: the name again on the right, an inequality, a part with no value.
    for (const resp of ["x = 2, x = x + 1", "x = 2, x > 3", "x = 2, x =", "x = 2 or", ", x = 2", "x = 2,, x = 3", "x == 2, x == 3"]) {
      expect((await g(resp, "2, 3")).correct, resp).toBe(false);
    }
    // A letter of the problem after a number is the problem's letter, not a unit: read as a solution's value.
    expect(await g("x = 2m, x = 3m", "2m, 3m", ["x", "m"])).toMatchObject({ correct: true });
    expect(await g("x = 2m, x = 3m", "x = 2m or x = 3m", ["x", "m"])).toMatchObject({ correct: true });
    expect(await g("x = 2m, x = 4m", "2m, 3m", ["x", "m"])).toMatchObject({ correct: false });
    expect(await check("solve((x - 2*m)*(x - 3*m), x)", "x = 2m, x = 3m", ["x", "m"])).toMatchObject({ ok: true });
    expect(await g("x = 2 m, x = 3 m", "2, 3")).toMatchObject({ correct: false, unreadable: true });
    // Brackets nested past any real answer are refused before the parser sees them (it would stop the job), alone or in a list.
    const nested = (open: string, close: string, depth: number, inside = "2") => `${open.repeat(depth)}${inside}${close.repeat(depth)}`;
    for (const depth of [61, 150, 200]) {
      for (const [open, close] of [["(", ")"], ["[", "]"], ["sin(", ")"], ["sqrt(", ")"], ["((", "))"]]) {
        const deep = nested(open!, close!, open === "((" ? depth / 2 + 1 : depth);
        for (const text of [deep, `x = ${deep}, x = 3`, `x = 3 or x = ${deep}`, `x ∈ {${deep}, 3}`, `2 + ${deep}`]) {
          const t0 = Date.now();
          expect(await g(text, "2, 3"), `${open} x${depth}: ${text.slice(0, 20)}`).toMatchObject({ correct: false, unreadable: true });
          expect((await check("solve(x**2 - 5*x + 6, x)", text)).reason, `${open} x${depth}`).toMatch(/doesn't parse/);
          expect(Date.now() - t0).toBeLessThan(2000);
        }
      }
    }
    for (const form of ["expanded", "factored", "simplified"]) expect(await v.call<Grade>("om_grade", ["expression", nested("(", ")", 150, "x + 1"), "x + 1", ["x"], 1e-9, 1e-9, null, form]), form).toMatchObject({ unreadable: true });
    // Nesting a real answer has is read as before.
    expect(await g(nested("(", ")", 10), "2")).toMatchObject({ correct: true });
    expect(await g(nested("(", ")", 60), "2")).toMatchObject({ correct: true });
    expect(await g(`x = ${nested("(", ")", 10)}, x = ${nested("sqrt(", ")", 3, "6561")}`, "2, 3")).toMatchObject({ correct: true });
    expect(await g("sqrt(1 + sqrt(1 + sqrt(1 + (2x + 1)^2)))", "sqrt(1 + sqrt(1 + sqrt(1 + (2x + 1)^2)))")).toMatchObject({ correct: true });
    expect(await g("[[1, (2 + (3))], [((4)), 5]]", "[[1, 5], [4, 5]]")).toMatchObject({ correct: true });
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

  describe("the form a problem asks its answer in (MU2)", () => {
    const g = (resp: string, exp: string, form: unknown, vars: string[] = ["x"]) => v.call<Grade>("om_grade", ["expression", resp, exp, vars, 1e-9, 1e-9, null, form]);
    const check = (code: string, stated: string, form: unknown, vars: string[] = ["x"]) => v.call<Check>("om_check", ["expression", code, stated, vars, 1e-9, 1e-9, form]);
    /** Each answer is equal to the expected one and in the form. */
    const right = async (form: string, expected: string, answers: string[], vars?: string[]) => {
      for (const resp of answers) expect(await g(resp, expected, form, vars), `${resp} for ${expected} (${form})`).toMatchObject({ correct: true, feedback: null });
    };
    /** Each answer is equal to the expected one, and wrong for not being in the form (counted, with the reason). */
    const notInForm = async (form: string, expected: string, answers: string[], why: RegExp, vars?: string[]) => {
      for (const resp of answers) {
        const r = await g(resp, expected, form, vars);
        expect(r, `${resp} for ${expected} (${form})`).toMatchObject({ correct: false });
        expect(r.feedback, resp).toMatch(why);
        expect(r.unreadable, resp).toBeUndefined();
      }
    };
    /** Each answer hides its form: asked for again, not counted. */
    const unread = async (form: string, expected: string, answers: string[], why: RegExp, vars?: string[]) => {
      for (const resp of answers) {
        const r = await g(resp, expected, form, vars);
        expect(r, `${resp} for ${expected} (${form})`).toMatchObject({ correct: false, unreadable: true });
        expect(r.feedback, resp).toMatch(why);
      }
    };

    it("expanded: nothing in the answer, as written, multiplies a sum", async () => {
      const expected = "x^2 + 2x + 1";
      await right("expanded", expected, ["x^2 + 2x + 1", "1 + 2x + x^2", "x*x + 2*x + 1", "x² + 2x + 1", "x^2 + x + x + 1", "y = x^2 + 2x + 1", "(x^2 + 2x + 1)", "1(x^2 + 2x + 1)", "(x^2 + 2x + 1)/1", "x^2 + (2x + 1)", "x^2 + 2(x) + 1"]);
      await notInForm("expanded", expected, ["(x+1)^2", "(x + 1)(x + 1)", "x(x + 2) + 1", "(x + 1)*x + x + 1", "((x+1)^2)", "(x+1)^(4/2)", "(x+1)(x+1)^1", "(x+1)^3/(x+1)", "x^2 + 2x + 1 + (x+1)^2 - (x+1)^2", "sqrt((x+1)^4)"], /isn't expanded/);
      // A number before a bracket is the same as the sum once read, so it is told from the answer as written.
      await right("expanded", "3x + 12", ["3x + 12", "12 + 3x", "3*x + 12", "y = 3x + 12"]);
      await notInForm("expanded", "3x + 12", ["3(x + 4)", "(x + 4)*3", "3(x + 4) + 0", "2(x + 4) + x + 4", "y = 3(x + 4)", "(6x + 24)/2"], /isn't expanded/);
      await right("expanded", "x^2 - 2x + 1", ["x^2 - 2x + 1", "-2x + x^2 + 1"]);
      await notInForm("expanded", "x^2 - 2x + 1", ["x^2 - (2x - 1)"], /isn't expanded/);
      await right("expanded", "(x + 1)/2", ["x/2 + 1/2", "0.5x + 0.5", "(1/2)x + 1/2"]);
      await right("expanded", "a^2 - b^2", ["a^2 - b^2"], ["a", "b"]);
      await notInForm("expanded", "a^2 - b^2", ["(a - b)(a + b)"], /isn't expanded/, ["a", "b"]);
      // A sum in an exponent, under a fraction's line or under a root is left as it is: only products and whole powers are multiplied out.
      for (const answer of ["x*e^(x+1) + x", "2^(x+1) + x", "x/(x+1)^2 + 1", "x sqrt(x+1) + 1", "x^(a+1) + x", "2 sin(x + 1) + x", "ln(x) + ln(y)", "1/(2(x+1))"]) await right("expanded", answer, [answer], ["x", "y", "a"]);
      // A wrong answer is wrong as before, whatever its form; an unreadable one is still asked for again.
      expect(await g("x^2 + 1", expected, "expanded")).toMatchObject({ correct: false, feedback: null, parsed: "x**2 + 1" });
      expect(await g("(x+2)^2", expected, "expanded")).toMatchObject({ correct: false, feedback: null });
      expect(await g("x^2 + 2x + 1 +", expected, "expanded")).toMatchObject({ unreadable: true });
      // Numbers have no form to judge.
      expect(await v.call<Grade>("om_grade", ["numeric", "2*(3 + 4)", "14", [], 1e-9, 1e-9, null, "expanded"])).toMatchObject({ correct: true });
    });

    it("factored: a product whose factors factor no further; common_factor: whose brackets have nothing in common left", async () => {
      await right("factored", "(x - 2)(x - 3)", ["(x - 2)(x - 3)", "(x-3)*(x-2)", "(2 - x)(3 - x)", "(3 - x)*(2 - x)", "-(2 - x)(x - 3)", "((x-2))((x-3))", "1(x-2)(x-3)", "(x-2)^1 (x-3)", "y = (x-2)(x-3)"]);
      await notInForm("factored", "(x - 2)(x - 3)", ["x^2 - 5x + 6", "x(x - 5) + 6", "x^2 - 2x - 3x + 6", "(x - 2)*x - 3(x - 2)", "(x^2 - 5x + 6)^1", "(x^2 - 5x + 6)*1", "(x^2-5x+6)^(2/2)", "1/(1/(x^2 - 5x + 6))"], /isn't factored/);
      // Fully: a factor that factors again, or a number left in a bracket, isn't.
      await right("factored", "x(x - 1)(x + 1)", ["x(x - 1)(x + 1)", "(x + 1)*x*(x - 1)", "x(1 - x)(-1 - x)"]);
      await notInForm("factored", "x(x - 1)(x + 1)", ["x(x^2 - 1)", "(x^2 - x)(x + 1)", "x^3 - x"], /isn't factored/);
      await right("factored", "2(x + 2)", ["2(x + 2)", "(x + 2)*2", "-2(-x - 2)"]);
      await notInForm("factored", "2(x + 2)", ["2x + 4", "(2x + 4)"], /isn't factored/);
      await right("factored", "2(x + 1)(x + 2)", ["2(x + 1)(x + 2)", "(x + 2)*2*(x + 1)", "2(x + 1)^(1 + 0)(x + 2)"]);
      await notInForm("factored", "2(x + 1)(x + 2)", ["(2x + 2)(x + 2)"], /isn't factored/);
      await right("factored", "6(2x + 3)", ["6(2x + 3)"]);
      await notInForm("factored", "6(2x + 3)", ["12x + 18", "2(6x + 9)", "3(4x + 6)"], /isn't factored/);
      // A square, a factor that doesn't factor over the rationals, fractions and decimals in a factor, several variables, roots and functions.
      await right("factored", "(x + 1)^2", ["(x + 1)^2", "(x + 1)(x + 1)"]);
      await right("factored", "(x^2 + 1)(x - 1)", ["(x^2 + 1)(x - 1)"]);
      await right("factored", "(x - 1/2)(x + 3)", ["(x - 1/2)(x + 3)", "(2x - 1)(x + 3)/2", "(x - 0.5)(x + 3)", "0.5(2x - 1)(x + 3)"]);
      await right("factored", "(a - b)(a + b)", ["(a - b)(a + b)"], ["a", "b"]);
      await notInForm("factored", "(a - b)(a + b)", ["a^2 - b^2"], /isn't factored/, ["a", "b"]);
      await right("factored", "3x(x + 2)", ["3x(x + 2)"]);
      await notInForm("factored", "3x(x + 2)", ["x(3x + 6)"], /isn't factored/);
      for (const answer of ["sqrt(x)(x + 1)", "(e^x - 1)(e^x + 1)", "sin(x)(1 + cos(x))", "(x - sqrt(2))(x + sqrt(2))", "(x-2)(x+2)/(x(x+1))", "e^x + e^(-x)", "e^(2x)(x + 1)"]) await right("factored", answer, [answer]);
      await notInForm("factored", "(e^x - 1)(e^x + 1)", ["e^(2x) - 1"], /isn't factored/);
      // A factor is a polynomial: a letter under a line inside it, or a root or an absolute value around the sum, doesn't hide the sum.
      await notInForm("factored", "(x - 2)(x - 3)", ["x^2(1 - 5/x + 6/x^2)", "sqrt((x^2-5x+6)^2)", "e^(ln(x^2 - 5x + 6))"], /isn't factored/);
      expect((await g("abs(x^2-5x+6)", "(x - 2)(x - 3)", "factored")).correct).toBe(false);
      // "Factor out the greatest common factor" asks for less: common_factor. The bracket may factor further; nothing common may be left in it.
      await right("common_factor", "4x(x^2 - 2x + 1)", ["4x(x^2 - 2x + 1)", "4x(x - 1)^2", "4x(1 - 2x + x^2)", "(x^2 - 2x + 1)*4x"]);
      await notInForm("common_factor", "4x(x^2 - 2x + 1)", ["4x^3 - 8x^2 + 4x", "4(x^3 - 2x^2 + x)", "x(4x^2 - 8x + 4)", "2x(2x^2 - 4x + 2)"], /common factor/);
      await right("common_factor", "x(x^2 - 4)", ["x(x^2 - 4)", "x(x - 2)(x + 2)"]);
      await notInForm("common_factor", "x(x^2 - 4)", ["x^3 - 4x"], /common factor/);
      await notInForm("factored", "x(x - 2)(x + 2)", ["x(x^2 - 4)"], /isn't factored/);
    });

    it("simplified: like terms collected, and nothing left to cancel in a fraction", async () => {
      await right("simplified", "x + 8", ["x + 8", "8 + x", "y = x + 8"]);
      await notInForm("simplified", "x + 8", ["3(x+2) - 2(x-1)", "x + 3 + 5", "x + 8 + 0", "2x - x + 8", "(2x + 16)/2 + 0"], /isn't simplified/);
      await notInForm("simplified", "5x", ["2x + 3x"], /isn't simplified/);
      await notInForm("simplified", "x^3", ["x*x*x", "x^4/x"], /isn't simplified/);
      await notInForm("simplified", "x + 1", ["(x^2 - 1)/(x - 1)", "(x^2 + 2x + 1)/(x + 1)", "(x^3 + 1)/(x^2 - x + 1)", "(x+1)(x-1)/(x-1)", "(2x + 2)/2", "2(x + 1)/2"], /isn't simplified/);
      await notInForm("simplified", "x + 3", ["(x^2+3x)/x"], /isn't simplified/);
      await notInForm("simplified", "(x+3)/(x-2)", ["(x^2 + 5x + 6)/(x^2 - 4)"], /isn't simplified/);
      await notInForm("simplified", "3x/(2y)", ["(6x^2 y)/(4 x y^2)", "6x/(4y)"], /isn't simplified/, ["x", "y"]);
      await notInForm("simplified", "sqrt(x^2 + 1)", ["sqrt(x^2 + 2x + 1 - 2x)"], /isn't simplified/);
      expect(await v.call<Grade>("om_grade", ["expression", "6/8", "3/4", [], 1e-9, 1e-9, null, "simplified"])).toMatchObject({ correct: false });
      // A sign moved between the top and the bottom, or in front, is the same answer.
      await right("simplified", "(x+1)/(1-x)", ["(x+1)/(1-x)", "-(x+1)/(x-1)", "(-x-1)/(x-1)"]);
      await right("simplified", "x/(x-1)", ["x/(x-1)", "-x/(1-x)"]);
      // Two tidy ways of writing it are both simplified: multiplied out or factored, split or as one fraction, a root above or below.
      await right("simplified", "(x + 1)^2", ["(x + 1)^2", "x^2 + 2x + 1"]);
      await right("simplified", "x^2 + 2x + 1", ["(x + 1)^2"]);
      await right("simplified", "x(x + 1)", ["x^2 + x"]);
      await right("simplified", "(x + 3)/(x - 2)", ["(x + 3)/(x - 2)", "(3+x)/(x-2)", "1 + 5/(x-2)"]);
      await right("simplified", "x^2/(x+1)", ["x - 1 + 1/(x+1)"]);
      await right("simplified", "(3x - 1)/2", ["3x/2 - 1/2", "(3x-1)/2", "1.5x - 0.5"]);
      await right("simplified", "1/sqrt(x)", ["1/sqrt(x)", "sqrt(x)/x", "x^(-1/2)"]);
      await right("simplified", "2x/(x^2 - 1)", ["2x/(x^2-1)", "2x/((x-1)(x+1))"]);
      await right("simplified", "x/(2y)", ["x/(2y)", "(1/2)(x/y)", "0.5x/y"], ["x", "y"]);
      // Fractions left added up where the expected answer is one fraction aren't simplified; a sum of fractions is a fine expected answer.
      await notInForm("simplified", "(x + y)/(x*y)", ["1/x + 1/y"], /isn't simplified/, ["x", "y"]);
      await notInForm("simplified", "2x/(x^2-1)", ["1/(x+1) + 1/(x-1)"], /isn't simplified/);
      await right("simplified", "1/(x+1) + 1/(x-1)", ["1/(x+1) + 1/(x-1)", "2x/(x^2-1)"]);
      // Not judged: identities.
      await right("simplified", "sin(2x)", ["2 sin(x) cos(x)"]);
    });

    it("refuses an answer that hides its form, as unreadable: a function doing the work, a power written as a decimal", async () => {
      await unread("expanded", "x^2 + 2x + 1", ["expand((x+1)^2)", "expand (x+1)^2", "Pow(x+1, 2)", "Mul(x+1, x+1)", "simplify((x+1)^2)", "factor(x^2 + 2x + 1)"], /write it out yourself, without (expand|Pow|Mul|simplify|factor)\(\)/);
      await unread("factored", "(x - 2)(x - 3)", ["factor(x^2 - 5x + 6)", "Mul(x - 2, x - 3)", "cancel(x^2 - 5x + 6)", "together(x^2 - 5x + 6)", "apart(x^2 - 5x + 6)", "collect(x^2 - 5x + 6, x)", "factor_terms(x^2 - 5x + 6)", "horner(x^2 - 5x + 6)", "sympify(x^2 - 5x + 6)"], /write it out yourself/);
      await unread("simplified", "x + 1", ["simplify((x^2-1)/(x-1))", "cancel((x^2-1)/(x-1))", "nsimplify(x + 1)"], /write it out yourself/);
      await unread("common_factor", "2(x + 2)", ["factor(2x + 4)"], /write it out yourself/);
      await unread("expanded", "x^2 + 2x + 1", ["(x+1)^2.0", "(x+1)^(4.0/2)"], /whole number or a fraction/);
      await unread("factored", "(x - 2)(x - 3)", ["(x^2 - 5x + 6)^1.0"], /whole number or a fraction/);
      // With no form asked for, these are read as before.
      expect(await g("expand((x+1)^2)", "x^2 + 2x + 1", null)).toMatchObject({ correct: true });
      // A letter of the problem that is also a function's name is a letter; plain functions are fine.
      expect(await g("N^2 + 2N + 1", "N^2 + 2N + 1", "expanded", ["N"])).toMatchObject({ correct: true });
      expect(await g("sin(x) + cos(x)", "sin(x) + cos(x)", "expanded")).toMatchObject({ correct: true });
      // An item's own answer is held to the same.
      expect((await check("expand((x + 1)**2)", "expand((x+1)^2)", "expanded")).reason).toMatch(/can't be held to the form "expanded": write it out yourself, without expand\(\)/);
      expect((await check("factor(x**2 - 5*x + 6)", "factor(x^2 - 5x + 6)", "factored")).reason).toMatch(/can't be held to the form/);
    });

    it("refuses a written item whose own answer isn't in the form it asks for", async () => {
      expect(await check("expand((x + 1)**2)", "x^2 + 2x + 1", "expanded")).toMatchObject({ ok: true });
      expect((await check("expand((x + 1)**2)", "(x + 1)^2", "expanded")).reason).toMatch(/isn't expanded/);
      expect(await check("expand(3*(x + 4))", "3x + 12", "expanded")).toMatchObject({ ok: true });
      expect((await check("expand(3*(x + 4))", "3(x + 4)", "expanded")).reason).toMatch(/isn't expanded/);
      expect(await check("expand(x*(exp(x+1)+1))", "x*e^(x+1) + x", "expanded")).toMatchObject({ ok: true });
      expect(await check("factor(x**2 - 5*x + 6)", "(x - 2)(x - 3)", "factored")).toMatchObject({ ok: true });
      expect((await check("factor(x**2 - 5*x + 6)", "x^2 - 5x + 6", "factored")).reason).toMatch(/isn't factored/);
      expect(await check("factor(2*x + 4)", "2(x + 2)", "factored")).toMatchObject({ ok: true });
      expect((await check("factor(2*x + 4)", "2x + 4", "factored")).reason).toMatch(/isn't factored/);
      // A "take out the common factor" item is refused as "factored" and proved as "common_factor".
      for (const [code, stated] of [["4*x*(x**2 - 2*x + 1)", "4x(x^2 - 2x + 1)"], ["x*(x**2 - 4)", "x(x^2 - 4)"]]) {
        expect((await check(code!, stated!, "factored")).reason, stated).toMatch(/isn't factored completely/);
        expect(await check(code!, stated!, "common_factor"), stated).toMatchObject({ ok: true });
      }
      expect((await check("4*x*(x**2 - 2*x + 1)", "4(x^3 - 2x^2 + x)", "common_factor")).reason).toMatch(/common factor/);
      // Simplified: the problem's own expression, handed back as its answer, is refused.
      expect(await check("simplify((x**2 - 1)/(x - 1))", "x + 1", "simplified")).toMatchObject({ ok: true });
      for (const [code, stated] of [["simplify((x**2 - 1)/(x - 1))", "(x^2 - 1)/(x - 1)"], ["simplify(3*(x+2) - 2*(x-1))", "3(x+2) - 2(x-1)"], ["2*x + 3*x", "2x + 3x"], ["x**3", "x*x*x"], ["Rational(3, 4)*x", "6x/8"]]) {
        expect((await check(code!, stated!, "simplified")).reason, stated).toMatch(/isn't simplified/);
      }
      expect(await check("apart(2*x/(x**2 - 1))", "1/(x+1) + 1/(x-1)", "simplified")).toMatchObject({ ok: true });
      // A wrong answer is said to be wrong, not ill-formed; with no form, or one that isn't known, any equal answer is proved.
      expect((await check("expand((x + 1)**2)", "x^2 + 2x + 2", "expanded")).reason).toMatch(/!= computed/);
      for (const form of [null, "", "tidy", "expand", "EXPANDED", " expanded", "expanded\n", "expanded; import os", "sp.expand", "__import__('os')", ["expanded"], { expanded: true }, 1, true]) {
        expect(await g("(x+1)^2", "x^2 + 2x + 1", form), JSON.stringify(form)).toMatchObject({ correct: true });
        expect(await check("expand((x + 1)**2)", "(x + 1)^2", form), JSON.stringify(form)).toMatchObject({ ok: true });
      }
      expect(await v.call<Grade>("om_grade", ["expression", "(x+1)^2", "x^2 + 2x + 1", ["x"], 1e-9, 1e-9])).toMatchObject({ correct: true });
    });

    it("tells a form without doing the work: a large power costs nothing, and what can't be told is never taken as right", async () => {
      const timed = async <T>(what: string, run: () => Promise<T>): Promise<T> => {
        const t0 = Date.now();
        const result = await run();
        expect(Date.now() - t0, what).toBeLessThan(200);
        return result;
      };
      await g("x", "x", "expanded"); // the checker is started
      for (const power of ["(x+1)^10000", "(x+1)^99999", "(x+y+z+1)^60"]) {
        const vars = ["x", "y", "z"];
        expect((await timed(power, () => g(power, power, "expanded", vars))).feedback, power).toMatch(/isn't expanded/);
        expect((await timed(power, () => check(power.replace("^", "**"), power, "expanded", vars))).reason, power).toMatch(/isn't expanded/);
        expect(await timed(power, () => g(power, power, "factored", vars)), power).toMatchObject({ correct: true });
        expect(await timed(power, () => g(power, power, "simplified", vars)), power).toMatchObject({ correct: true });
      }
      for (const dodge of ["x^2+2x+1 + 0*(x+1)^99999", "(x+1)^2 + 0*x^99999", "(x+1)^2 (x+1)^99999/(x+1)^99999"]) {
        expect((await timed(dodge, () => g(dodge, "x^2 + 2x + 1", "expanded"))).feedback, dodge).toMatch(/isn't expanded/);
      }
      // A factor too large to factor in a check's time: asked for again, never accepted, and at once.
      for (const dodge of ["(x-2)(x-3)(x^99999 - 1)^0", "(x-2)(x-3)(x^999 - 1)^0"]) {
        expect(await timed(dodge, () => g(dodge, "(x-2)(x-3)", "factored")), dodge).toMatchObject({ correct: false, unreadable: true });
      }
      expect((await timed("high power", () => check("x**99999 - 1", "x^99999 - 1", "factored"))).reason).toMatch(/can't be held to the form "factored": its powers are too high/);
      for (const dodge of ["(x^2 - 5x + 6)(x^99999+1)^0", "(x^2-5x+6)^99999/(x^2-5x+6)^99998"]) {
        expect((await timed(dodge, () => g(dodge, "(x-2)(x-3)", "factored"))).correct, dodge).toBe(false);
      }
      // Long and deep answers are walked without recursion.
      const longSum = Array.from({ length: 150 }, (_, k) => `x^${k + 1}`).join(" + ");
      expect(await g(longSum, longSum, "expanded")).toMatchObject({ correct: true });
      expect((await g(longSum, longSum, "factored")).correct).toBe(false);
      expect(await g(longSum, longSum, "simplified")).toMatchObject({ correct: true });
      const deep = `${"(".repeat(60)}x + 1${")".repeat(60)}`;
      for (const form of ["expanded", "factored", "simplified"]) expect((await g(deep, "x + 1", form)).correct, form).toBe(true);
    });

    it("holds the parser's own functions and a problem's letters to the same rules, and bounds work with several letters", async () => {
      // sum, pow, max, min and round are the parser's own: they would do the work too. abs is plain math, as Abs is.
      await unread("simplified", "5x", ["sum((2x, 3x))", "sum([2x, 3x])", "max(5x, 5x)", "min(5x, 5x)", "round(5)x"], /write it out yourself, without (sum|max|min|round)\(\)/);
      await unread("expanded", "x^2 + 2x + 1", ["pow(x + 1, 2)"], /without pow\(\)/);
      await unread("factored", "(x - 2)(x - 3)", ["sum((x^2, -5x, 6))"], /without sum\(\)/);
      expect(await g("abs(x) + 1", "Abs(x) + 1", "simplified")).toMatchObject({ correct: true });
      expect(await g("x*abs(x) + abs(x)", "x*Abs(x) + Abs(x)", "expanded")).toMatchObject({ correct: true });
      // Several letters: a high power is refused before SymPy factors it, at once.
      const timed = async (what: string, run: () => Promise<Grade | Check>) => {
        const t0 = Date.now();
        const result = await run();
        expect(Date.now() - t0, what).toBeLessThan(300);
        return result;
      };
      await g("x", "x", "factored", ["x", "y", "z"]);
      for (const form of ["factored", "common_factor"]) {
        for (const big of ["x^60 - y^60", "x^30 - y^30", "(x+y+z+1)^60 + 1", "(x+y+z+1)^20 + 1", "x^40 y - x y^40"]) {
          expect(await timed(`${big} (${form})`, () => g(big, big, form, ["x", "y", "z"])), `${big} (${form})`).toMatchObject({ correct: false, unreadable: true });
          expect(((await timed(`${big} (${form})`, () => check(big.replaceAll("^", "**").replace("y -", "*y -").replace("x y", "x*y"), big, form, ["x", "y", "z"]))) as Check).reason, big).toMatch(/can't be held to the form/);
        }
      }
      // Ordinary factoring in two letters is still judged.
      await right("factored", "(x - y)(x + y)(x^2 + y^2)", ["(x - y)(x + y)(x^2 + y^2)"], ["x", "y"]);
      await notInForm("factored", "(x - y)(x + y)(x^2 + y^2)", ["x^4 - y^4", "(x^2 - y^2)(x^2 + y^2)"], /isn't factored/, ["x", "y"]);
      await right("factored", "(x - y)(x^2 + x y + y^2)", ["(x - y)(x^2 + x*y + y^2)"], ["x", "y"]);
      await notInForm("factored", "(x - y)(x^2 + x y + y^2)", ["x^3 - y^3"], /isn't factored/, ["x", "y"]);
      await right("common_factor", "x y(x^5 - y^5)", ["x*y*(x^5 - y^5)"], ["x", "y"]);
    });

    it("reads the answer a second time, unevaluated, by the same math-only parser", async () => {
      // Letters named like the classes the unevaluated reading builds with are still letters.
      for (const name of ["Add", "Mul", "Pow"]) {
        const expanded = `x^2 + 2*x*${name} + ${name}^2`;
        expect(await check(`expand((x + ${name})**2)`, expanded, "expanded", ["x", name]), name).toMatchObject({ ok: true });
        expect(await g(expanded, expanded, "expanded", ["x", name]), name).toMatchObject({ correct: true });
        expect((await g(`(x + ${name})^2`, expanded, "expanded", ["x", name])).feedback, name).toMatch(/isn't expanded/);
        expect((await g(`2${name} + 3${name}`, `5*${name}`, "simplified", [name])).feedback, name).toMatch(/isn't simplified/);
        expect(await g(`(x - ${name})(x + ${name})`, `x^2 - ${name}^2`, "factored", ["x", name]), name).toMatchObject({ correct: true });
      }
      // Hostile text never gets as far as either reading.
      for (const hostile of ["__import__('os').getcwd()", "(x+1)^2 if True else __import__('os')", "expand('__import__(\"os\")')", "().__class__.__mro__", "x^2 + 2x + 1; import os", "x.__class__", "(lambda: x)()", "x^2 + 2x + 1 # __import__('os')"]) {
        for (const form of ["expanded", "factored", "common_factor", "simplified"]) expect(await g(hostile, "x^2 + 2x + 1", form), hostile).toMatchObject({ correct: false, unreadable: true });
      }
      // Answers that are plain math, equal to the expected one, and so do reach the second reading: it builds
      // SymPy's own classes from them and nothing else (a number, a name from the problem, an operator, a plain function).
      for (const form of ["expanded", "factored", "common_factor", "simplified"]) {
        for (const plain of ["x", "x*1", "x**1", "-(-x)", "x + 0*x", "sqrt(x)^2", "abs(x)*x/abs(x)", "x*Mul", "x*Add/Add"]) {
          const r = await g(plain, plain.includes("Mul") ? "x*Mul" : "x", form, ["x", "Mul", "Add"]);
          expect(typeof r.correct, `${plain} (${form})`).toBe("boolean");
          expect(r.parsed === null || /^[-+*/() .0-9A-Za-z]*$/.test(r.parsed), `${plain} (${form}): ${r.parsed}`).toBe(true);
        }
      }
    });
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
