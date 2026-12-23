import type { Notice } from "../notices";

/** Engine 4's own closed list of messages (the shared notices.ts stays untouched). Only these codes are ever shown. */
const PUB_NOTICES: Record<string, Notice> = {
  pub_paused: { tone: "ok", text: "Engine 4 is paused: nothing is published, manually or on a schedule." },
  pub_resumed: { tone: "ok", text: "Engine 4 is running." },
  pub_bad_request: { tone: "warn", text: "That request was not understood. Nothing was changed." },
  pub_not_found: { tone: "error", text: "That article no longer exists or is not drafted." },
  img_uploaded: { tone: "ok", text: "Image uploaded. Check the alt text below and tick that it matches the picture; any earlier approval was cancelled." },
  img_empty: { tone: "warn", text: "No file was chosen. Nothing was uploaded." },
  img_too_big: { tone: "warn", text: "That file is larger than 4 MB. Export a smaller JPEG, PNG or WebP and try again." },
  img_bad_type: { tone: "warn", text: "Only JPEG, PNG and WebP pictures are accepted (the file's contents were checked, not its name)." },
  img_too_small: { tone: "warn", text: "That picture is too small. It must be at least 1200 × 630 pixels. It was not kept." },
  img_bad_dims: { tone: "warn", text: "That picture is larger than 8000 pixels on a side. It was not kept." },
  img_busy: { tone: "warn", text: "A publish is running for this article right now. The picture was not attached; try again in a minute." },
  img_host_error: { tone: "error", text: "The image host (Cloudinary) did not accept the upload. Nothing was changed; try again, or run npm run pub:cloudinary-check." },
  img_not_configured: { tone: "error", text: "Image hosting is not configured (the Cloudinary variables are missing on the server). Nothing was uploaded." },
  img_not_drafted: { tone: "error", text: "That article is not drafted, so it cannot get an image." },
  alt_saved: { tone: "ok", text: "Alt text saved. Any earlier approval was cancelled because the public text changed." },
  alt_needs_image: { tone: "warn", text: "Upload an image first." },
  alt_busy: { tone: "warn", text: "A publish is running for this article right now. Try again in a minute." },
  alt_bad: { tone: "warn", text: "Alt text must be between 1 and 125 characters." },
  pub_approved: { tone: "ok", text: "Approved. Choose Publish now or schedule a time below." },
  pub_not_approved_gate: { tone: "error", text: "Not approved: a required check fails (see the checklist). Nothing was changed." },
  pub_ack_required: { tone: "warn", text: "Not approved: tick each warning you accept and give a reason for it. Nothing was changed." },
  pub_reason_required: { tone: "warn", text: "Not approved: each accepted warning needs a reason of at least 5 characters." },
  pub_busy: { tone: "warn", text: "A publish is running for this article right now. Nothing was changed." },
  pub_stale: { tone: "warn", text: "The image, alt text or status changed while you approved. Nothing was approved; review again." },
  pub_withdrawn: { tone: "ok", text: "Approval withdrawn." },
  pub_nothing_to_withdraw: { tone: "warn", text: "There was no approval to withdraw." },
  pub_scheduled: { tone: "ok", text: "Scheduled. It goes live within 10 minutes after that time, if everything still matches what you approved." },
  pub_too_soon: { tone: "warn", text: "Choose a time at least 2 minutes from now." },
  pub_too_far: { tone: "warn", text: "Choose a time within 180 days." },
  pub_bad_time: { tone: "warn", text: "That date and time were not understood. Nothing was scheduled." },
  pub_not_approved: { tone: "warn", text: "Approve the article first. Nothing was scheduled." },
  pub_schedule_cancelled: { tone: "ok", text: "Schedule cancelled. The article is still approved." },
  pub_not_scheduled: { tone: "warn", text: "Nothing was scheduled." },
  pub_publish_sent: { tone: "ok", text: "Publishing started. It takes about a minute; reload this page to follow it." },
  pub_publish_not_sent: { tone: "error", text: "Could not reach Inngest, so nothing was started. The article is still approved." },
  pub_publish_paused: { tone: "warn", text: "Engine 4 is paused. Resume it on the Publish page first." },
  pub_publish_not_approved: { tone: "warn", text: "Approve the article first. Nothing was started." },
  pub_unpublished: { tone: "ok", text: "Taken down. The address now answers \"gone\" and the slug stays reserved." },
  pub_not_live: { tone: "warn", text: "That post is not live." },
};

export function pubNoticeFor(code: string | undefined): Notice | null {
  return (code && Object.hasOwn(PUB_NOTICES, code) ? PUB_NOTICES[code] : null) ?? null;
}
