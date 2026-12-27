import { PipeTransform } from "@nestjs/common";
import { ZodType } from "zod";
import { ApiError } from "./api-error";

export class ZodPipe implements PipeTransform {
  constructor(private readonly schema: ZodType) {}

  transform(value: unknown) {
    const parsed = this.schema.safeParse(value ?? {});
    if (!parsed.success) {
      const message = parsed.error.issues
        .map((issue) => `${issue.path.join(".") || "body"}: ${issue.message}`)
        .join("; ");
      throw new ApiError(400, "VALIDATION_ERROR", message);
    }
    return parsed.data;
  }
}
