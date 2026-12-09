# Northstar grader notes

## Public app

The public app is published at <https://brightonmallen.github.io/personal-finance-system/>. It uses the Supabase project URL and publishable key in `config.js`.

## Test logins

| User type | Username | Password |
|---|---|---|
| Account owner | `owner.demo@northstar.test` | `NorthstarOwner2026!` |
| Summary viewer | `viewer.demo@northstar.test` | `NorthstarView2026!` |

The Supabase access layer has been applied. Create these two Auth users in the Supabase dashboard with the credentials above; the database trigger assigns their roles in the separate `app_profiles` table. The summary viewer can access only count and percentage indicators; finance tables are protected by row-level security.

## Setup checklist

1. Create the two Auth users above in Supabase Authentication → Users. Mark their emails as confirmed for testing.
2. Ensure the repository’s GitHub Pages source is set to GitHub Actions and wait for the Pages workflow to finish.

Do not place a service-role key in the public repository.
