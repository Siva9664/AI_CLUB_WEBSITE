# Page Changes Documentation

This document tracks changes made to the AI Club website pages during the redesign phase.

## ChatPage
- Fixed chat input handling to prevent empty message submission
- Added proper session expiration handling on 401 responses
- Improved bot response rendering with link support
- Added disclaimer for automated answers

## API Client (api.js)
- Added 401 status handling for authentication flows
- Special case: /api/auth/me does not trigger session-expired event
- Enhanced error reporting with status codes and issue details
- CSRF token management for unsafe methods

## Backend Rate Limiting
- Login attempt rate limiting per account (max 10 per 15min window)
- Login attempt rate limiting per IP (max 120 per 15min window)
- Automatic stale entry cleanup
- Rate limit state clearing for testing

## Test Reports
- API test report documentation updated
- Assessment module report documentation updated

## Failure States
- Session expired handling on frontend
- Authentication error reporting with details
- Rate limit exceeded handling
- Account inactive detection
