# Contact WhatsApp Card Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development
> or superpowers:executing-plans to implement this plan task by task.

**Goal:** Deliver a Contact card with owner-protected WhatsApp history and a path to safe replies.

**Architecture:** The card uses signed HubSpot requests. Fastify resolves the portal, reads
the current owner, and returns a bounded page from the tenant's test channel. Card replies
use the WhatsApp Cloud API directly and reserve one attempt in Postgres before sending.

**Tech Stack:** Node 22+, Fastify, PostgreSQL, Vitest, HubSpot App Cards.

**Spec:** [Contact card design](../specs/2026-11-28-contact-whatsapp-card-design.md).

## Tasks

- [x] Add a signed history route and integration tests for owner changes, manager triage,
  cross-portal requests, invalid signatures, and expired windows. Route input is CRM contact
  ID plus optional UUID cursor; output is message ID, direction, text, status and timestamp,
  plus next cursor and window expiry.
- [x] Wire the HubSpot owner adapter and Postgres history adapter. Read tenant/app state,
  CRM owner and active HubSpot user by ID. Scope all history reads by portal-derived tenant,
  local contact and its single configured channel. Use an explicit per-portal manager allowlist.
- [x] Add the Contact App Card and its dependency manifest. Use HubSpot UI components and
  `hubspot.fetch`. Display loading, failure, empty, pagination and window states. Verify
  with project validation, server typecheck, and tests.
- [x] Add signed POST on the existing scoped resource. Reserve each operation once with
  `ON CONFLICT DO NOTHING`. Reuse the configured active WhatsApp account and existing
  conversation; never send after its window closes. Test a duplicate and closed-window
  request, then add the card composer and periodic refresh for the latest page.
- [ ] Test two HubSpot users in the sandbox, including a transfer of ownership and access
  from the Inbox and record timeline. Update `docs/status.md` with evidence and open items.
