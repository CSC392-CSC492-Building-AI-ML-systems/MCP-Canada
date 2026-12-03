import { describe, expect, it } from "vitest";
import { addPlace, bestIndexes, bestLabel, FULL_MESSAGE, MAX_PLACES, MIN_PLACES } from "./comparison-builder";

describe("comparison builder", () => {
  it("opens a comparison with 2 places and holds up to 5", () => {
    expect(MIN_PLACES).toBe(2);
    expect(MAX_PLACES).toBe(5);
  });

  it("adds places up to five", () => {
    let ids: string[] = [];
    for (const id of ["a", "b", "c", "d", "e"]) ids = addPlace(ids, id).ids;
    expect(ids).toEqual(["a", "b", "c", "d", "e"]);
    expect(ids).toHaveLength(MAX_PLACES);
  });

  it("blocks a sixth place with a message and keeps the list unchanged", () => {
    const five = ["a", "b", "c", "d", "e"];
    const result = addPlace(five, "f");
    expect(result.ids).toBe(five);
    expect(result.error).toBe(FULL_MESSAGE);
  });

  it("does not add the same place twice or an empty choice", () => {
    expect(addPlace(["a"], "a")).toEqual({ ids: ["a"], error: "That place is already in the comparison." });
    expect(addPlace(["a"], "").error).toMatch(/Choose a neighbourhood/);
  });
});

describe("best value in a row", () => {
  it("marks the highest value when higher is better", () => {
    expect([...bestIndexes([62, 81, 74], "higher")]).toEqual([1]);
  });

  it("marks the lowest value when lower is better", () => {
    expect([...bestIndexes([2100, 1650, 1900], "lower")]).toEqual([1]);
  });

  it("marks both tied values (3 places, 2 searched and 1 suggested, one tie)", () => {
    const best = bestIndexes([1650, 1900, 1650], "lower");
    expect([...best]).toEqual([0, 2]);
    expect(bestLabel(best)).toBe("Tied best");
  });

  it("never treats a missing value as best or as zero", () => {
    expect([...bestIndexes([null, 1900, 2100], "lower")]).toEqual([1]);
    expect([...bestIndexes([undefined, 40, 70], "higher")]).toEqual([2]);
  });

  it("marks nothing when fewer than two places have a value", () => {
    expect(bestIndexes([null, 1900, null], "lower").size).toBe(0);
    expect(bestIndexes([null, null], "higher").size).toBe(0);
    expect(bestIndexes([], "higher").size).toBe(0);
  });

  it("marks nothing when every value is the same", () => {
    expect(bestIndexes([50, 50, 50], "higher").size).toBe(0);
  });

  it("labels a single winner as Best", () => {
    expect(bestLabel(new Set([2]))).toBe("Best");
  });
});
