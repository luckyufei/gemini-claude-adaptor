// src/index.ts (v2.0 with Tool Use support)

export interface Env {
	// GEMINI_API_KEY: string;
}

const MODEL_MAP = {
	"sonnet": "gemini-2.5-flash",
	"opus": "gemini-2.5-pro",
	"haiku": "gemini-2.5-flash-lite",
} as const;


const GEMINI_API_BASE = "https://generativelanguage.googleapis.com/v1beta/models/";

export default {
	async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
		if (request.method === 'OPTIONS') {
			return handleOptions();
		}
		if (request.method !== 'POST') {
			return new Response('Method Not Allowed', { status: 405 });
		}

		const authHeader = request.headers.get('Authorization') || '';
		const geminiApiKey = authHeader.replace(/^Bearer\s+/, '');
		if (!geminiApiKey) {
			return new Response('Missing Gemini API Key', { status: 401 });
		}

		const claudeRequest = await request.clone().json() as any;
			// 模型名称转换
		const claudeModelType = Object.keys(MODEL_MAP).find(key => claudeRequest.model.includes(key)) as 'sonnet' | 'opus' | 'haiku';
		const modelName = MODEL_MAP[claudeModelType] ?? MODEL_MAP['sonnet'];

		// --- 核心修改：将 Claude 的消息和工具定义转换为 Gemini 格式 ---
		const geminiRequest = convertClaudeToGemini(claudeRequest);

		const stream = claudeRequest.stream || false;
		const geminiUrl = `${GEMINI_API_BASE}${modelName}:${stream ? 'streamGenerateContent' : 'generateContent'}?key=${geminiApiKey}`;

		const geminiResponse = await fetch(geminiUrl, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify(geminiRequest),
		});

		// 响应处理部分保持不变，但需要一个新的转换函数
		if (!stream) {
			if (!geminiResponse.ok) {
				return new Response(geminiResponse.body, { status: geminiResponse.status });
			}
			const geminiData = await geminiResponse.json();
			// --- 核心修改：使用新的转换函数处理响应 ---
			const claudeResponse = convertGeminiToClaude(geminiData, claudeRequest.model);
			return new Response(JSON.stringify(claudeResponse), {
				headers: { 'Content-Type': 'application/json' },
			});
		} else {
			// 流式响应处理
			if (!geminiResponse.ok) {
				return new Response(geminiResponse.body, { status: geminiResponse.status });
			}
			
			// 创建转换流来处理 Gemini 流式响应并转换为 Claude 格式
			const { readable, writable } = new TransformStream();
			const writer = writable.getWriter();
			
			// 处理流式响应
			if (geminiResponse.body) {
				ctx.waitUntil(processGeminiStream(geminiResponse.body, writer, claudeRequest.model));
			} else {
				ctx.waitUntil(writer.close());
			}
			
			return new Response(readable, {
				headers: { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' },
			});
		}
	},
};

// --- 新增：Claude 请求到 Gemini 请求的转换主函数 ---
export function convertClaudeToGemini(claudeRequest: any): any {
	const geminiRequest: any = {
		contents: mapClaudeMessagesToGemini(claudeRequest.messages),
		generationConfig: {
			maxOutputTokens: claudeRequest.max_tokens || 8192,
			temperature: claudeRequest.temperature || 0.7,
			topP: claudeRequest.top_p || 1,
		},
	};

	if (claudeRequest.system) {
		geminiRequest.systemInstruction = { parts: [{ text: claudeRequest.system }] };
	}

    // --- 新增：工具定义转换 ---
	if (claudeRequest.tools) {
		geminiRequest.tools = [{
			functionDeclarations: claudeRequest.tools.map((tool: any) => ({
				name: tool.name,
				description: tool.description,
				parameters: tool.input_schema, // 直接映射，因为两者 schema 兼容
			})),
		}];
	}

    // --- 新增：强制工具调用转换 ---
    if (claudeRequest.tool_choice && claudeRequest.tool_choice.type === 'tool') {
        geminiRequest.toolConfig = {
            functionCallingConfig: {
                mode: 'ANY',
                allowedFunctionNames: [claudeRequest.tool_choice.name]
            }
        }
    } else if (claudeRequest.tool_choice && claudeRequest.tool_choice.type === 'auto') {
         geminiRequest.toolConfig = {
            functionCallingConfig: {
                mode: 'AUTO',
            }
        }
    }


	return geminiRequest;
}

// --- 新增：消息历史记录的转换函数 (处理 tool_result 的关键) ---
export function mapClaudeMessagesToGemini(messages: any[]): any[] {
	const geminiMessages = [];
	for (let i = 0; i < messages.length; i++) {
		const msg = messages[i];
		if (msg.role === 'user') {
			// 处理字符串内容（简单消息）
			if (typeof msg.content === 'string') {
				geminiMessages.push({
					role: 'user',
					parts: [{ text: msg.content }],
				});
			} else if (Array.isArray(msg.content)) {
				// 检查是否是 tool_result
				const toolResultContent = msg.content.find((c: any) => c.type === 'tool_result');
				if (toolResultContent) {
					// 查找上一个 assistant 消息中的 tool_use 请求以获取函数名
					const prevAssistantMsg = messages[i - 1];
					const toolUseContent = prevAssistantMsg?.content?.find?.((c: any) => c.type === 'tool_use' && c.id === toolResultContent.tool_use_id);
					if (toolUseContent) {
						geminiMessages.push({
							role: 'tool', // Gemini 使用 'tool' 角色
							parts: [{
								functionResponse: {
									name: toolUseContent.name,
									response: {
										content: toolResultContent.content,
									},
								},
							}],
						});
					}
				} else {
					// 普通用户消息（数组格式）
					const textContent = msg.content.find((c: any) => c.type === 'text');
					if (textContent) {
						geminiMessages.push({
							role: 'user',
							parts: [{ text: textContent.text }],
						});
					}
				}
			}
		} else if (msg.role === 'assistant') {
			// 检查是否是 tool_use 响应
			const toolUseContent = msg.content?.find?.((c: any) => c.type === 'tool_use');
			if (toolUseContent) {
				geminiMessages.push({
					role: 'model',
					parts: [{
						functionCall: {
							name: toolUseContent.name,
							args: toolUseContent.input,
						},
					}],
				});
			} else {
				// 普通助手消息
				const textContent = msg.content?.find?.((c: any) => c.type === 'text');
				if (textContent) {
					geminiMessages.push({
						role: 'model',
						parts: [{ text: textContent.text }],
					});
				}
			}
		}
	}
	return geminiMessages;
}


// --- 新增：Gemini 响应到 Claude 响应的转换主函数 ---
export function convertGeminiToClaude(geminiData: any, model: string): any {
	const candidate = geminiData.candidates?.[0];
	if (!candidate) {
		return { error: 'No candidate found in Gemini response' };
	}

	const part = candidate.content?.parts?.[0];
	if (!part) {
		return { error: 'No parts found in Gemini response' };
	}

	// --- 新增：检查是否是 functionCall 响应 ---
	if (part.functionCall) {
		return {
			id: `msg_${Date.now()}`,
			type: 'message',
			role: 'assistant',
			model: model,
			content: [{
				type: 'tool_use',
				id: `toolu_${Date.now()}`, // 生成一个唯一的 tool use id
				name: part.functionCall.name,
				input: part.functionCall.args,
			}],
			stop_reason: 'tool_use',
			usage: {
				input_tokens: geminiData.usageMetadata?.promptTokenCount || 0,
				output_tokens: geminiData.usageMetadata?.candidatesTokenCount || 0,
			},
		};
	}

	// 如果不是 functionCall，就是普通的文本响应
	return {
		id: `msg_${Date.now()}`,
		type: 'message',
		role: 'assistant',
		model: model,
		content: [{ type: 'text', text: part.text || '' }],
		stop_reason: 'end_turn',
		usage: {
			input_tokens: geminiData.usageMetadata?.promptTokenCount || 0,
			output_tokens: geminiData.usageMetadata?.candidatesTokenCount || 0,
		},
	};
}

// --- 新增：处理 Gemini 流式响应的函数 ---
async function processGeminiStream(stream: ReadableStream<Uint8Array>, writer: WritableStreamDefaultWriter, model: string) {
	const reader = stream.getReader();
	const decoder = new TextDecoder();
	const encoder = new TextEncoder();
	
	try {
		while (true) {
			const { done, value } = await reader.read();
			if (done) break;
			
			const chunk = decoder.decode(value);
			const lines = chunk.split('\n');
			
			for (const line of lines) {
				if (line.startsWith('data: ')) {
					const data = line.slice(6); // Remove 'data: ' prefix
					if (data === '[DONE]') {
						// 发送结束事件
						await writer.write(encoder.encode('event: completion\ndata: {\"type\": \"completion\", \"completion\": \"\"}\n\n'));
						break;
					}
					
					try {
						const geminiChunk = JSON.parse(data);
						const claudeEvent = convertGeminiStreamChunkToClaude(geminiChunk, model);
						
						if (claudeEvent) {
							await writer.write(encoder.encode(`event: ${claudeEvent.event}\ndata: ${JSON.stringify(claudeEvent.data)}\n\n`));
						}
					} catch (e) {
						// 忽略解析错误
					}
				}
			}
		}
	} catch (error) {
		console.error('Stream processing error:', error);
	} finally {
		await writer.close();
		reader.releaseLock();
	}
}

// --- 新增：转换 Gemini 流式块到 Claude 格式 ---
export function convertGeminiStreamChunkToClaude(geminiChunk: any, model: string): { event: string; data: any } | null {
	const candidate = geminiChunk.candidates?.[0];
	if (!candidate) return null;
	
	const content = candidate.content;
	if (!content || !content.parts) return null;
	
	const part = content.parts[0];
	if (!part) return null;
	
	// 处理文本内容
	if (part.text) {
		return {
			event: 'completion',
			data: {
				type: 'completion',
				completion: part.text,
				model: model,
			}
		};
	}
	
	// 处理函数调用
	if (part.functionCall) {
		return {
			event: 'message',
			data: {
				type: 'message',
				message: {
					id: `msg_${Date.now()}`,
					type: 'message',
					role: 'assistant',
					model: model,
					content: [{
						type: 'tool_use',
						id: `toolu_${Date.now()}`,
						name: part.functionCall.name,
						input: part.functionCall.args,
					}],
					stop_reason: 'tool_use',
				},
			}
		};
	}
	
	return null;
}


function handleOptions() {
	return new Response(null, {
		headers: {
			'Access-Control-Allow-Origin': '*',
			'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
			'Access-Control-Allow-Headers': 'Content-Type, Authorization, Anthropic-Version, anthropic-beta', // 增加了 anthropic-beta
		},
	});
}
