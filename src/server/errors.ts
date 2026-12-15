export class AppError extends Error {
  constructor(public code: string, message: string, public status = 400, public details?: unknown) { super(message); }
}
export const notFound = (what = 'That item') => new AppError('NOT_FOUND', `${what} was not found.`, 404);
