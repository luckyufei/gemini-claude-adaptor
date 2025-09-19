# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

This is a **Gemini-Claude Adapter** - a Cloudflare Worker that acts as a proxy between Claude API clients and Google's Gemini API. It translates Claude API requests to Gemini format and vice versa, including support for tool use functionality.

## Key Architecture

### Core Components
- **Main Worker** (`src/index.ts`): Cloudflare Worker entry point
- **Request Conversion**: `convertClaudeToGemini()` - converts Claude requests to Gemini format
- **Response Conversion**: `convertGeminiToClaude()` - converts Gemini responses back to Claude format
- **Message Mapping**: `mapClaudeMessagesToGemini()` - handles complex message history conversion including tool use

### Key Features
- **Model Mapping**: Maps Claude models (sonnet/opus/haiku) to corresponding Gemini models
- **Tool Use Support**: Full translation of tool definitions, tool calls, and tool results
- **Authentication**: Extracts Gemini API key from Authorization header
- **CORS Support**: Handles OPTIONS requests for cross-origin requests

## Development Commands

### Testing
```bash
npm test              # Run all tests
npm test -- -u        # Update test snapshots
npm test -- --watch   # Run tests in watch mode
```

### Development & Deployment
```bash
npm run dev           # Start development server
npm run deploy        # Deploy to Cloudflare
npm run cf-typegen    # Generate TypeScript types from Wrangler config
```

### Type Checking
```bash
npx tsc --noEmit      # Type check without emitting files
```

## Test Structure

### Unit Tests (`src/index.test.ts`)
- Tests for individual conversion functions
- Covers message conversion, tool handling, error cases
- 16+ comprehensive test cases

### Integration Tests (`test/index.spec.ts`)
- Tests the full worker functionality
- Uses Cloudflare's testing utilities
- Tests both unit-style and integration-style

## Configuration Files

- `wrangler.jsonc` - Cloudflare Worker configuration
- `vitest.config.mts` - Test configuration with Workers pool
- `tsconfig.json` - TypeScript configuration (main)
- `test/tsconfig.json` - TypeScript configuration for tests

## Key Dependencies

- `@cloudflare/vitest-pool-workers` - Testing Cloudflare Workers
- `wrangler` - Cloudflare Workers development tool
- `vitest` - Testing framework
- `typescript` - TypeScript support

## API Structure

### Request Flow
1. Client sends Claude-formatted request to worker
2. Worker extracts Gemini API key from Authorization header
3. Converts Claude request to Gemini format
4. Forwards request to Gemini API
5. Converts Gemini response back to Claude format
6. Returns response to client

### Supported Features
- ✅ Text message conversion
- ✅ System prompts
- ✅ Tool definitions
- ✅ Tool calls (function calling)
- ✅ Tool results
- ✅ Model mapping
- ✅ Error handling
- ✅ Streaming responses

## Common Development Tasks

When working on this adapter:
1. **Add new test cases** in `src/index.test.ts` for any new functionality
2. **Run type checking** with `npx tsc --noEmit` before committing
3. **Update snapshots** if response formats change
4. **Test both unit and integration** scenarios
