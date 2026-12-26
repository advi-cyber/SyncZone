import type { NextFunction, Request, Response } from 'express';
import type { AnyZodObject, ZodEffects } from 'zod';
import { AppError } from '../utils/AppError';

type ValidatableSchema = AnyZodObject | ZodEffects<AnyZodObject>;

export function validateBody(schema: ValidatableSchema) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const result = schema.safeParse(req.body);
    if (!result.success) {
      const details = result.error.issues.map((issue) => ({
        field: issue.path.join('.'),
        message: issue.message,
      }));
      next(new AppError('Please check the submitted fields.', 400, 'VALIDATION_ERROR', details));
      return;
    }
    req.body = result.data;
    next();
  };
}

export function validateQuery(schema: ValidatableSchema) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const result = schema.safeParse(req.query);
    if (!result.success) {
      const details = result.error.issues.map((issue) => ({
        field: issue.path.join('.'),
        message: issue.message,
      }));
      next(new AppError('Please check the query parameters.', 400, 'VALIDATION_ERROR', details));
      return;
    }
    resQueryStore(req, result.data);
    next();
  };
}

function resQueryStore(req: Request, data: unknown): void {
  Object.assign(req, { validatedQuery: data });
}
