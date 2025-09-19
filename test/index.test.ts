// src/index.test.ts

import { describe, it, expect, vi } from 'vitest';
// 注意：因为我们的转换函数没有默认导出，需要用这种方式导入
import * as adapter from '../src/index';

// 从模块中解构出我们需要测试的函数
// Vitest 会自动模拟模块，所以我们需要用 vi.importActual 来获取真实函数
const { convertClaudeToGemini, convertGeminiToClaude, mapClaudeMessagesToGemini, convertGeminiStreamChunkToClaude } = await vi.importActual<typeof adapter>('../src/index');


describe('Claude to Gemini Request Conversion', () => {

    it('should convert a simple user message', () => {
        const claudeRequest = {
            model: 'claude-3-opus-20240229',
            messages: [{ role: 'user', content: 'Hello, world!' }],
            max_tokens: 100,
        };
        const geminiRequest = convertClaudeToGemini(claudeRequest);

        expect(geminiRequest.contents).toEqual([
            { role: 'user', parts: [{ text: 'Hello, world!' }] }
        ]);
        expect(geminiRequest.generationConfig.maxOutputTokens).toBe(100);
    });

    it('should handle system prompts', () => {
        const claudeRequest = {
            model: 'claude-3-5-sonnet-20240620',
            messages: [{ role: 'user', content: 'Who are you?' }],
            system: 'You are a helpful assistant.',
        };
        const geminiRequest = convertClaudeToGemini(claudeRequest);

        expect(geminiRequest.systemInstruction).toEqual({
            parts: [{ text: 'You are a helpful assistant.' }]
        });
    });

    it('should convert tool definitions', () => {
        const claudeRequest = {
            model: 'claude-3-opus-20240229',
            messages: [{ role: 'user', content: 'What is the weather in SF?' }],
            tools: [{
                name: 'get_weather',
                description: 'Get the current weather',
                input_schema: {
                    type: 'object',
                    properties: { location: { type: 'string' } },
                },
            }],
        };
        const geminiRequest = convertClaudeToGemini(claudeRequest);

        expect(geminiRequest.tools).toBeDefined();
        expect(geminiRequest.tools[0].functionDeclarations[0]).toMatchObject({
            name: 'get_weather',
            description: 'Get the current weather',
            parameters: {
                type: 'object',
                properties: { location: { type: 'string' } },
            },
        });
    });

    it('should convert a tool result message from user', () => {
        const claudeMessages = [
            { role: 'user', content: [{ type: 'text', text: 'What is the weather in SF?' }] },
            {
                role: 'assistant',
                content: [{
                    type: 'tool_use',
                    id: 'toolu_123',
                    name: 'get_weather',
                    input: { location: 'San Francisco' },
                }],
            },
            {
                role: 'user',
                content: [{
                    type: 'tool_result',
                    tool_use_id: 'toolu_123',
                    content: '{"temperature": 72, "unit": "F"}',
                }],
            },
        ];
        const geminiMessages = mapClaudeMessagesToGemini(claudeMessages);

        // 我们关心的是第三条消息的转换
        expect(geminiMessages[2].role).toBe('tool');
        expect(geminiMessages[2].parts[0].functionResponse).toMatchObject({
            name: 'get_weather',
            response: {
                content: '{"temperature": 72, "unit": "F"}',
            },
        });
    });

    it('should handle auto tool choice', () => {
        const claudeRequest = {
            model: 'claude-3-opus-20240229',
            messages: [{ role: 'user', content: 'Use a tool if needed' }],
            tools: [{
                name: 'test_tool',
                description: 'A test tool',
                input_schema: { type: 'object', properties: {} },
            }],
            tool_choice: { type: 'auto' },
        };
        const geminiRequest = convertClaudeToGemini(claudeRequest);

        expect(geminiRequest.toolConfig.functionCallingConfig.mode).toBe('AUTO');
    });

    it('should handle specific tool choice', () => {
        const claudeRequest = {
            model: 'claude-3-opus-20240229',
            messages: [{ role: 'user', content: 'Use the specific tool' }],
            tools: [{
                name: 'specific_tool',
                description: 'A specific tool',
                input_schema: { type: 'object', properties: {} },
            }],
            tool_choice: { type: 'tool', name: 'specific_tool' },
        };
        const geminiRequest = convertClaudeToGemini(claudeRequest);

        expect(geminiRequest.toolConfig.functionCallingConfig.mode).toBe('ANY');
        expect(geminiRequest.toolConfig.functionCallingConfig.allowedFunctionNames).toEqual(['specific_tool']);
    });
});


describe('Gemini to Claude Response Conversion', () => {

    it('should convert a simple text response', () => {
        const geminiResponse = {
            candidates: [{
                content: {
                    parts: [{ text: 'I am a large language model.' }],
                    role: 'model',
                },
            }],
            usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 8 },
        };
        const claudeResponse = convertGeminiToClaude(geminiResponse, 'claude-3-opus-20240229');

        expect(claudeResponse.content).toEqual([{
            type: 'text',
            text: 'I am a large language model.',
        }]);
        expect(claudeResponse.role).toBe('assistant');
        expect(claudeResponse.stop_reason).toBe('end_turn');
        expect(claudeResponse.usage.input_tokens).toBe(10);
    });

    it('should convert a function calling response', () => {
        const geminiResponse = {
            candidates: [{
                content: {
                    parts: [{
                        functionCall: {
                            name: 'get_weather',
                            args: { location: 'Tokyo' },
                        },
                    }],
                    role: 'model',
                },
            }],
        };
        const claudeResponse = convertGeminiToClaude(geminiResponse, 'claude-3-opus-20240229');

        expect(claudeResponse.stop_reason).toBe('tool_use');
        const toolUseContent = claudeResponse.content[0];
        expect(toolUseContent.type).toBe('tool_use');
        expect(toolUseContent.name).toBe('get_weather');
        expect(toolUseContent.input).toEqual({ location: 'Tokyo' });
        expect(toolUseContent.id).toMatch(/^toolu_\d+$/); // 检查 ID 格式是否正确
    });

    it('should handle empty gemini response', () => {
        const geminiResponse = {};
        const claudeResponse = convertGeminiToClaude(geminiResponse, 'claude-3-opus-20240229');

        expect(claudeResponse.error).toBe('No candidate found in Gemini response');
    });

    it('should handle gemini response with no parts', () => {
        const geminiResponse = {
            candidates: [{
                content: {
                    role: 'model',
                    // No parts array
                },
            }],
        };
        const claudeResponse = convertGeminiToClaude(geminiResponse, 'claude-3-opus-20240229');

        expect(claudeResponse.error).toBe('No parts found in Gemini response');
    });
});

describe('Edge Cases and Error Handling', () => {

    it('should handle empty messages array', () => {
        const messages: any[] = [];
        const geminiMessages = mapClaudeMessagesToGemini(messages);

        expect(geminiMessages).toEqual([]);
    });

    it('should handle messages with unknown role', () => {
        const messages = [
            { role: 'system', content: 'System message' },
            { role: 'user', content: 'Hello' }
        ] as any;
        const geminiMessages = mapClaudeMessagesToGemini(messages);

        // Should only process user and assistant messages
        expect(geminiMessages).toHaveLength(1);
        expect(geminiMessages[0].role).toBe('user');
    });

    it('should handle tool result without matching tool use', () => {
        const messages = [
            {
                role: 'user',
                content: [{
                    type: 'tool_result',
                    tool_use_id: 'nonexistent',
                    content: 'result'
                }]
            }
        ];
        const geminiMessages = mapClaudeMessagesToGemini(messages);

        // Should not create tool response if no matching tool use found
        expect(geminiMessages).toHaveLength(0);
    });

    it('should handle assistant message with empty content', () => {
        const messages = [
            { role: 'assistant', content: [] }
        ];
        const geminiMessages = mapClaudeMessagesToGemini(messages);

        expect(geminiMessages).toHaveLength(0);
    });

    it('should handle user message with empty content array', () => {
        const messages = [
            { role: 'user', content: [] }
        ];
        const geminiMessages = mapClaudeMessagesToGemini(messages);

        expect(geminiMessages).toHaveLength(0);
    });

    it('should handle mixed content types in user message', () => {
        const messages = [
            {
                role: 'user',
                content: [
                    { type: 'text', text: 'Hello' },
                    { type: 'image', source: { type: 'base64', data: 'abc123' } }
                ]
            }
        ];
        const geminiMessages = mapClaudeMessagesToGemini(messages);

        // Should only extract text content
        expect(geminiMessages).toHaveLength(1);
        expect(geminiMessages[0].parts[0].text).toBe('Hello');
    });
});

describe('Streaming Response Conversion', () => {

    it('should convert gemini text stream chunk to claude format', () => {
        const geminiChunk = {
            candidates: [{
                content: {
                    parts: [{ text: 'Hello ' }],
                    role: 'model'
                }
            }]
        };
        const claudeEvent = convertGeminiStreamChunkToClaude(geminiChunk, 'claude-3-opus-20240229');

        expect(claudeEvent).toEqual({
            event: 'completion',
            data: {
                type: 'completion',
                completion: 'Hello ',
                model: 'claude-3-opus-20240229'
            }
        });
    });

    it('should convert gemini function call stream chunk to claude format', () => {
        const geminiChunk = {
            candidates: [{
                content: {
                    parts: [{
                        functionCall: {
                            name: 'get_weather',
                            args: { location: 'Tokyo' }
                        }
                    }],
                    role: 'model'
                }
            }]
        };
        const claudeEvent = convertGeminiStreamChunkToClaude(geminiChunk, 'claude-3-opus-20240229');

        expect(claudeEvent?.event).toBe('message');
        expect(claudeEvent?.data.message.role).toBe('assistant');
        expect(claudeEvent?.data.message.stop_reason).toBe('tool_use');
        expect(claudeEvent?.data.message.content[0].type).toBe('tool_use');
        expect(claudeEvent?.data.message.content[0].name).toBe('get_weather');
        expect(claudeEvent?.data.message.content[0].input).toEqual({ location: 'Tokyo' });
    });

    it('should return null for empty gemini chunk', () => {
        const geminiChunk = {};
        const claudeEvent = convertGeminiStreamChunkToClaude(geminiChunk, 'claude-3-opus-20240229');

        expect(claudeEvent).toBeNull();
    });

    it('should return null for gemini chunk with no parts', () => {
        const geminiChunk = {
            candidates: [{
                content: {
                    role: 'model'
                    // No parts
                }
            }]
        };
        const claudeEvent = convertGeminiStreamChunkToClaude(geminiChunk, 'claude-3-opus-20240229');

        expect(claudeEvent).toBeNull();
    });
});
