/** An error whose code and message are safe to send to the client (no PHI). */
export class HttpError extends Error {
  constructor(
    public readonly statusCode: number,
    public readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export const unauthorized = () => new HttpError(401, 'unauthenticated', 'Please sign in.');
export const forbidden = () => new HttpError(403, 'forbidden', "You don't have access to this.");
