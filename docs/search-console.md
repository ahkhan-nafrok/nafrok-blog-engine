# Search Console for the nafrok.com owner

Use a single Google account with verified access to the Search Console domain property `sc-domain:nafrok.com`. This version uses OAuth directly. Stop the service-account, Workload Identity Federation and IAM instructions. No extra Search Console user, private key, or local token script is needed.

## Connect once

1. The production dashboard is `https://nafrok-blog-engine.vercel.app/dashboard`. Register `https://nafrok-blog-engine.vercel.app/api/gsc/callback` in the Google OAuth web client. Remove obsolete GSC callbacks for `nafrok-0-2.vercel.app` or `www.nafrok.com` from this client only. Both serve the public website.
2. Sign into Google with the verified property owner. Open [Google Personal mode setup](https://console.cloud.google.com/auth/overview/personal). Create the personal project Google offers and choose **Web application**. Name the client **NAFROK Search Console**. Add the exact URL from step 1 under **Authorized redirect URIs**. Save the client ID and secret securely. This client belongs to the personal project. Only its creator can authorize it. Personal mode is a permanent project choice and avoids the seven-day expiry of External testing grants. See [Google's onboarding instructions](https://support.google.com/cloud/answer/15544987?hl=en).
3. In that same personal project open [API Library](https://console.cloud.google.com/apis/library), find **Google Search Console API** and enable it. The earlier service account project can remain untouched.
4. In the blog engine Vercel project, open **Settings → Environment Variables** and add the following in **Production only**. Mark the client secret sensitive. Keep the system-provided VERCEL_ENV enabled.

```dotenv
GSC_ENABLED=true
GSC_CLIENT_ID=your-web-client-id.apps.googleusercontent.com
GSC_CLIENT_SECRET=your-web-client-secret
GSC_REDIRECT_URI=https://nafrok-blog-engine.vercel.app/api/gsc/callback
```

5. Deploy this code with the new variables. Confirm the production Inngest app includes `engine1-search-console-weekly` among its ten functions. No schedule or new Inngest key is needed.
6. Sign into the engine at the production hostname from step 1. In Dashboard click **Connect Google Search Console**, select the same owner and grant read-only Search Console access. The app checks property access before saving. Look for **Connected** and the connection time.
7. With Engine 1 running, invoke **engine1-search-console-weekly** once in Inngest with empty data or wait for Sunday at 08:23 IST. Reload the dashboard. Compare the displayed period against **Performance → Search results → Web** in Google. The Links screen shows different information.

## Operation

The authorization requests only [webmasters.readonly](https://developers.google.com/webmaster-tools/v1/how-tos/authorizing). This grant can read all Search Console properties available to that Google account. The application targets only nafrok.com. The offline credential is stored encrypted in the separate MongoDB collection `searchConsoleGrants` using a key derived from the OAuth client secret. Do not share the secret, authorization code, cookies or tokens. After rotating the client secret, redeploy and reconnect. A failed reconnection leaves the previously saved credential unchanged.

Each Sunday the independent Inngest job imports finalized web performance for Thursday through Wednesday in Google reporting dates. The first run collects one week. The job respects the pause switch and skips any week already saved. It makes up to four Search Analytics requests per attempt with two retries. It stores property totals independently of up to 250 page rows, 500 query rows and 500 page/query rows. Some queries are omitted by Google. The weekly reports persist in `searchConsoleWeekly`. No scores or schedules of the four engines depend on these reports.

- **redirect_uri_mismatch** means compare the registered redirect URI with GSC_REDIRECT_URI including protocol, hostname, path and trailing slash.
- **client_user_mismatch** means use the personal project's creator, who should be the verified property owner.
- **Property check failed** means confirm the Search Console API is enabled in the OAuth client's project and the selected account can view the nafrok.com domain property.
- **Google OAuth HTTP 400 or 401** means check the client ID and secret, then reconnect. A connection timestamp records the last successful authorization, not a live status check.
- Disable imports with `GSC_ENABLED=false` and redeploy. Revoke access in [Google Account connections](https://myaccount.google.com/connections) to invalidate the grant. Disabling alone preserves reports and the encrypted grant.
