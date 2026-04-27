import type { TeacherRef, ValidatorResult } from "../types.js";

export interface Validator {
  name: string;
  validate(t: TeacherRef): Promise<ValidatorResult>;
}
