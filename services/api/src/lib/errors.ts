import type { FastifyError, FastifyReply, FastifyRequest } from "fastify";
import { ZodError } from "zod";

export class AppError extends Error {
  constructor(
    public readonly statusCode: number,
    message: string,
    public readonly details?: unknown,
  ) {
    super(message);
    this.name = new.target.name;
  }
}

export class BadRequestError extends AppError {
  constructor(message: string, details?: unknown) {
    super(400, message, details);
  }
}

export class ForbiddenError extends AppError {
  constructor(message = "Forbidden") {
    super(403, message);
  }
}

export class NotFoundError extends AppError {
  constructor(message = "Resource not found") {
    super(404, message);
  }
}

export class ConflictError extends AppError {
  constructor(message = "Conflict") {
    super(409, message);
  }
}

export class InsufficientStockError extends AppError {
  constructor(message = "Insufficient stock") {
    super(409, message);
  }
}

function extractPgCode(error: unknown): string | undefined {
  if (!error || typeof error !== "object") return undefined;
  const direct = (error as { code?: unknown }).code;
  if (typeof direct === "string") return direct;
  const cause = (error as { cause?: unknown }).cause;
  if (cause && typeof cause === "object") {
    const causeCode = (cause as { code?: unknown }).code;
    if (typeof causeCode === "string") return causeCode;
  }
  return undefined;
}

export function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

export function globalErrorHandler(
  error: FastifyError | Error,
  request: FastifyRequest,
  reply: FastifyReply,
) {
  if (error instanceof AppError) {
    return reply.status(error.statusCode).send({
      error: error.message,
      ...(error.details !== undefined ? { details: error.details } : {}),
    });
  }

  if (error instanceof ZodError) {
    return reply.status(400).send({
      error: "Invalid request",
      details: error.flatten(),
    });
  }

  // Fastify rate-limit / validation / JSON syntax errors
  if ("statusCode" in error && typeof error.statusCode === "number" && error.statusCode < 500) {
    return reply.status(error.statusCode).send({
      error: error.message,
    });
  }

  const pgCode = extractPgCode(error);
  if (pgCode === "23505") {
    return reply.status(409).send({ error: "Resource already exists" });
  }
  if (pgCode === "23503") {
    return reply.status(400).send({ error: "Referenced resource does not exist" });
  }
  if (pgCode === "23514") {
    return reply.status(409).send({ error: "Constraint violation" });
  }
  if (pgCode === "22P02") {
    return reply.status(400).send({ error: "Invalid identifier format" });
  }

  request.log.error({ err: error }, "Unhandled server error");
  return reply.status(500).send({ error: "Internal server error" });
}
