# Claude connector (MCP)

The CRM exposes a remote MCP server at `https://sales-crm-mgh.vercel.app/api/mcp`. Claude (claude.ai, desktop, mobile) connects to it as a custom connector.

## How it is secured
- Sign-in is Supabase Auth's OAuth 2.1 server: the person signs in with their CRM account and approves the connection on `/oauth/consent`.
- Claude then holds a Supabase access token (it carries `client_id`). The endpoint verifies it against the project's signing keys and runs **every query with that token**, so the database's row-level rules apply exactly as in the CRM.
- Only people who are company admin / sales manager (no restricted custom role) in an active, non-sandbox company get in; super admins see all companies. Others get 401.
- Tools: list_companies, search_conversations, get_conversation, list_tasks, whatsapp_activity, list_bookings (read); create_task (assigned to yourself only), complete_task, add_conversation_note (internal, never sent). **No tool sends WhatsApp messages.**
- 120 calls per minute per person.

## One-time setup (Supabase dashboard, project crm-kapso-staging)
1. Authentication > OAuth Server: enable it; set **Authorization Path** to `/oauth/consent`; enable **Allow dynamic OAuth apps** (dynamic client registration), which Claude needs.
2. Authentication > URL Configuration: Site URL must be `https://sales-crm-mgh.vercel.app`.
3. Authentication > Signing Keys: use an asymmetric key (ES256/RS256) for OAuth tokens.

## Connect from Claude
Settings > Connectors > Add custom connector > URL `https://sales-crm-mgh.vercel.app/api/mcp`. Sign in, press Allow.

## Remove access
Revoke the app under Authentication > OAuth Apps (Supabase), or deactivate the person in the CRM (the next call fails).
