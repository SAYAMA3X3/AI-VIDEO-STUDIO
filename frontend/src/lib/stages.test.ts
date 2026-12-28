import { expect, test } from "vitest";
import { stageState } from "./stages";
import type { Generation } from "./types";

const job = (status: Generation["status"]) => ({ status }) as Generation;

test("solo la primera etapa sin aprobar está abierta", () => {
  expect(stageState("script", 1, true, undefined)).toBe("approved");
  expect(stageState("characters", 1, true, undefined)).toBe("review");
  expect(stageState("scenes", 1, true, undefined)).toBe("locked");
});

test("la etapa abierta refleja su último intento", () => {
  expect(stageState("script", 0, false, undefined)).toBe("empty");
  expect(stageState("script", 0, true, job("running"))).toBe("running");
  expect(stageState("script", 0, true, job("error"))).toBe("error");
  expect(stageState("script", 0, true, job("cancelled"))).toBe("review");
});
