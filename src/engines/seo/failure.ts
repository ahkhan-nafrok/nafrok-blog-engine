/** A problem Engine 3 knows how to record (a cap, a rate limit, unusable model output): the run ends as `failed` and waits for you. */
export class SeoKnownFailure extends Error {
  constructor(
    public readonly kind: string,
    message: string,
  ) {
    super(message);
    this.name = "SeoKnownFailure";
  }
}
