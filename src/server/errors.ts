export class RequestError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export function notFound() {
  return new RequestError(
    404,
    "NOT_FOUND",
    "This ticket isn't available in this browser.",
  );
}
