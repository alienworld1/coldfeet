export class ClientError extends Error {
  constructor(
    message: string,
    readonly code?: string,
  ) {
    super(message);
  }
}

export async function responseJson<T>(response: Response): Promise<T> {
  if (!response.ok) {
    const error: { message?: string; code?: string } | undefined =
      await response.json().catch(() => undefined);
    throw new ClientError(
      error?.message ?? "Something went wrong. Try again.",
      error?.code,
    );
  }
  return response.json();
}
