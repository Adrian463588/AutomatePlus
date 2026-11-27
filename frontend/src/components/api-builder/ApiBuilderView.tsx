import React, { useEffect, useRef, useState } from 'react';
import { AlertCircle, CheckCircle2, Plus, Send, Server, Trash2, X } from 'lucide-react';
import { MAX_API_UI_RESPONSE_BYTES } from '@automate-plus/contracts';
import { type ActionIR, type SecretRef } from '@automate-plus/ir-schema';
import { ApiAssertionDraft, useAppStore } from '../../store/appStore.js';

type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'HEAD' | 'OPTIONS';
type BuilderTab = 'body' | 'headers' | 'assertions' | 'extract';

interface HeaderRow {
  key: string;
  value: string;
  secret?: SecretRef;
}

interface ResponseSnapshot {
  status: number;
  statusText: string;
  durationMs: number;
  headers: Record<string, string>;
  data: unknown;
  bodyTruncated: boolean;
}

interface BoundedResponseBody {
  text: string;
  truncated: boolean;
}

async function readResponseBodyBounded(response: Response): Promise<BoundedResponseBody> {
  const contentLength = response.headers.get('content-length');
  const declaredLength = contentLength === null ? undefined : Number(contentLength);
  if (declaredLength !== undefined && Number.isFinite(declaredLength) && declaredLength > MAX_API_UI_RESPONSE_BYTES) {
    throw new Error(`HTTP response body exceeds the ${MAX_API_UI_RESPONSE_BYTES} byte UI safety limit.`);
  }
  if (!response.body) {
    const text = await response.text();
    if (new TextEncoder().encode(text).byteLength > MAX_API_UI_RESPONSE_BYTES) {
      throw new Error(`HTTP response body exceeds the ${MAX_API_UI_RESPONSE_BYTES} byte UI safety limit.`);
    }
    return { text, truncated: false };
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  const chunks: string[] = [];
  let totalBytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      const availableBytes = MAX_API_UI_RESPONSE_BYTES - totalBytes;
      if (value.byteLength > availableBytes) {
        if (availableBytes > 0) chunks.push(decoder.decode(value.slice(0, availableBytes)));
        try {
          await reader.cancel();
        } catch {
          // The response is already bounded and the stream may be closed.
        }
        return { text: chunks.join(''), truncated: true };
      }
      totalBytes += value.byteLength;
      chunks.push(decoder.decode(value, { stream: true }));
    }
    const finalChunk = decoder.decode();
    if (finalChunk) chunks.push(finalChunk);
    return { text: chunks.join(''), truncated: false };
  } finally {
    reader.releaseLock();
  }
}

const tabs: BuilderTab[] = ['body', 'headers', 'assertions', 'extract'];

export const ApiBuilderView: React.FC = () => {
  const { activeSession: selectedSession, saveApiRequest, setFeedback } = useAppStore();
  const activeSession = selectedSession?.platform === 'api' ? selectedSession : undefined;
  const [method, setMethod] = useState<HttpMethod>('GET');
  const [url, setUrl] = useState('');
  const [headers, setHeaders] = useState<HeaderRow[]>([]);
  const [bodyContent, setBodyContent] = useState('');
  const [bodyEdited, setBodyEdited] = useState(false);
  const [activeTab, setActiveTab] = useState<BuilderTab>('body');
  const [assertions, setAssertions] = useState<ApiAssertionDraft[]>([]);
  const [extractions, setExtractions] = useState<Array<{ variableName: string; jsonPath: string }>>([]);
  const [lastResponse, setLastResponse] = useState<ResponseSnapshot>();
  const [requestError, setRequestError] = useState<string>();
  const [isSending, setIsSending] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const activeRequestRef = useRef<AbortController>();

  useEffect(() => () => activeRequestRef.current?.abort(), []);

  useEffect(() => {
    setBodyEdited(false);
    const request = [...(activeSession?.ir.steps ?? [])]
      .reverse()
      .find((step) => step.action === 'httpRequest' && step.apiPayload);

    if (!request?.apiPayload) {
      setMethod('GET');
      setUrl('');
      setHeaders([]);
      setBodyContent('');
      setExtractions([]);
      setAssertions([]);
      return;
    }

    setMethod(request.apiPayload.method as HttpMethod);
    setUrl(request.apiPayload.url);
    setHeaders(
      Object.entries(request.apiPayload.headers).map(([key, value]) => ({
        key,
        value: typeof value === 'string' ? value : '',
        secret: typeof value === 'string' ? undefined : value,
      })),
    );
    setBodyContent(typeof request.apiPayload.bodyContent === 'string' ? request.apiPayload.bodyContent : '');
    setExtractions(request.apiPayload.extractedVariables ?? []);
    const requestIndex = (activeSession?.ir.steps ?? []).reduce(
      (index, step, stepIndex) => step.action === 'httpRequest' && step.apiPayload ? stepIndex : index,
      -1,
    );
    setAssertions(
      (activeSession?.ir.steps ?? []).slice(requestIndex + 1)
        .filter(
          (step) =>
            step.action.startsWith('assert') &&
            ['assertStatusCode', 'assertJsonPath', 'assertHeader', 'assertResponseTime'].includes(step.action),
        )
        .map((step) => ({
          action: step.action as ApiAssertionDraft['action'],
          expectedValue: step.expectedValue ?? '',
          attributeName: step.attributeName ?? step.assertion?.jsonPath ?? step.assertion?.headerName,
        })),
    );
  }, [activeSession?.id, activeSession?.ir.updatedAt]);

  const updateHeader = (index: number, field: keyof HeaderRow, value: string) => {
    setHeaders((items) =>
      items.map((item, itemIndex) => (itemIndex === index
        ? { ...item, [field]: value, secret: field === 'value' ? undefined : item.secret }
        : item)),
    );
  };

  const addAssertion = (action: ApiAssertionDraft['action']) => {
    setAssertions((items) => [
      ...items,
      {
        action,
        expectedValue: '',
        attributeName: action === 'assertJsonPath' || action === 'assertHeader' ? '' : undefined,
      },
    ]);
  };

  const addExtraction = () => setExtractions((items) => [...items, { variableName: '', jsonPath: '' }]);
  const cancelRequest = () => activeRequestRef.current?.abort();

  const handleRequest = async (send: boolean) => {
    if (isSaving || isSending) return;
    if (!activeSession || activeSession.platform !== 'api') {
      setFeedback({ kind: 'blocked', message: 'Create and select an API session first.' });
      return;
    }

    if (!url.trim()) {
      setRequestError('A user-provided request URL is required.');
      setFeedback({ kind: 'blocked', message: 'Request blocked: enter a URL.' });
      return;
    }

    let parsedUrl: URL;
    try {
      parsedUrl = new URL(url.trim());
      if (!['http:', 'https:'].includes(parsedUrl.protocol) || parsedUrl.username || parsedUrl.password) {
        throw new Error('Use HTTP or HTTPS and keep credentials out of the URL.');
      }
    } catch {
      setRequestError('The request URL is not valid.');
      setFeedback({ kind: 'error', message: 'Request blocked: invalid URL.' });
      return;
    }

    const cleanHeaders = Object.fromEntries(
      headers.filter((header) => header.key.trim()).map((header) => [header.key.trim(), header.secret ?? header.value]),
    );
    const previous = [...activeSession.ir.steps].reverse().find((step) => step.action === 'httpRequest')?.apiPayload;
    const body = bodyEdited ? bodyContent.trim() : previous?.bodyContent ?? bodyContent.trim();
    const queryParams = previous?.queryParams ?? {};
    const methodAllowsBody = !['GET', 'HEAD', 'OPTIONS'].includes(method);

    if (body && !methodAllowsBody) {
      setRequestError(`${method} requests do not accept a request body.`);
      setFeedback({ kind: 'blocked', message: `Request blocked: ${method} does not accept a body.` });
      return;
    }

    if (bodyEdited && typeof body === 'string' && body && methodAllowsBody) {
      try {
        JSON.parse(body);
      } catch {
        setRequestError('The JSON body is invalid.');
        setFeedback({ kind: 'error', message: 'Request blocked: invalid JSON body.' });
        return;
      }
    }

    const validAssertions = assertions.filter(
      (assertion) =>
        assertion.expectedValue.trim() &&
        (assertion.action === 'assertStatusCode' ||
          assertion.action === 'assertResponseTime' ||
          assertion.attributeName?.trim()),
    );
    const request: ActionIR = {
      id: crypto.randomUUID(),
      schemaVersion: 2,
      stepNumber: activeSession.ir.steps.length + 1,
      platform: 'api',
      action: 'httpRequest',
      apiPayload: {
        method,
        url: parsedUrl.toString(),
        headers: cleanHeaders,
        queryParams,
        bodyType: body ? (bodyEdited ? 'json' : previous?.bodyType ?? 'json') : 'none',
        ...(body ? { bodyContent: body } : {}),
        extractedVariables: extractions
          .filter((item) => item.variableName.trim() && item.jsonPath.trim())
          .map((item) => ({ variableName: item.variableName.trim(), jsonPath: item.jsonPath.trim() })),
      },
      timeoutMs: 5000,
      timestamp: Date.now(),
      optional: false,
    };

    setRequestError(undefined);
    if (!send) {
      setIsSaving(true);
      try {
        await saveApiRequest(request, validAssertions);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        setRequestError(`Could not save the request: ${message}`);
      } finally {
        setIsSaving(false);
      }
      return;
    }

    const previewHeaders = new Headers();
    try {
      for (const [key, value] of Object.entries(cleanHeaders)) {
        if (typeof value !== 'string') throw new Error('The response preview requires a resolved header secret.');
        previewHeaders.set(key, value);
      }
      for (const [key, value] of Object.entries(queryParams)) {
        if (typeof value !== 'string') throw new Error('The response preview requires a resolved query secret.');
        parsedUrl.searchParams.set(key, value);
      }
      if (typeof body !== 'string') throw new Error('The response preview requires a resolved body secret.');
    } catch (error) {
      setRequestError(error instanceof Error ? error.message : String(error));
      return;
    }
    setIsSending(true);
    setLastResponse(undefined);
    setFeedback({ kind: 'pending', message: 'Sending the explicitly requested API request…' });

    const controller = new AbortController();
    activeRequestRef.current = controller;
    let timedOut = false;
    const timeoutId = window.setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, request.timeoutMs ?? 5000);

    try {
      await saveApiRequest(request, validAssertions);
      const startedAt = performance.now();
      const response = await fetch(parsedUrl, {
        method,
        headers: previewHeaders,
        body: body && methodAllowsBody ? body : undefined,
        signal: controller.signal,
      });
      const boundedBody = await readResponseBodyBounded(response);
      const raw = boundedBody.text;
      let data: unknown = raw;
      try {
        data = raw ? JSON.parse(raw) : null;
      } catch {
        // Keep non-JSON response bodies as text.
      }
      setLastResponse({
        status: response.status,
        statusText: response.statusText,
        durationMs: Math.round(performance.now() - startedAt),
        headers: Object.fromEntries(response.headers.entries()),
        data,
        bodyTruncated: boundedBody.truncated,
      });
      setFeedback({
        kind: response.ok ? 'success' : 'error',
        message: response.ok
          ? `Response received: ${response.status}${boundedBody.truncated ? `; body preview limited to ${MAX_API_UI_RESPONSE_BYTES} bytes.` : '.'}`
          : `Response received with HTTP error status ${response.status}.`,
      });
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') {
        const message = timedOut ? 'Request timed out after 5 seconds.' : 'Request cancelled.';
        setRequestError(message);
        setFeedback({ kind: 'cancelled', message });
      } else {
        const message = error instanceof Error ? error.message : String(error);
        setRequestError(`Request failed: ${message}`);
        setFeedback({ kind: 'error', message: `Request failed: ${message}` });
      }
    } finally {
      window.clearTimeout(timeoutId);
      if (activeRequestRef.current === controller) activeRequestRef.current = undefined;
      setIsSending(false);
    }
  };

  const responseIsError = Boolean(lastResponse && (lastResponse.status < 200 || lastResponse.status >= 300));
  const tabPanelId = `api-builder-panel-${activeTab}`;

  return (
    <section className="api-panel flex-1 flex flex-col min-w-0 min-h-0 bg-slate-950/60 text-xs overflow-hidden border-r border-slate-800">
      <header className="sprint-workspace-header p-4">
        <h1>API Builder</h1>
        <p>{activeSession ? 'Compose a request, then save or send it.' : 'Create or select an API session to get started.'}</p>
      </header>
      <div className="api-request-bar bg-slate-900 border-b border-slate-800 px-4 py-2 flex flex-wrap items-center gap-2">
        <label className="field-inline shrink-0">
          <span className="sr-only">HTTP method</span>
          <select
            id="api-http-method"
            name="method"
            value={method}
            onChange={(event) => setMethod(event.target.value as HttpMethod)}
          >
            <option>GET</option><option>POST</option><option>PUT</option><option>PATCH</option>
            <option>DELETE</option><option>HEAD</option><option>OPTIONS</option>
          </select>
        </label>
        <label className="flex-1 min-w-36">
          <span className="sr-only">Request URL</span>
          <input id="api-request-url" name="url" type="url" value={url} onChange={(event) => setUrl(event.target.value)} className="field w-full font-mono" />
        </label>
        <button
          type="button"
          onClick={isSending ? cancelRequest : () => void handleRequest(true)}
          disabled={isSaving || (!isSending && activeSession?.platform !== 'api')}
          title={isSending ? 'Cancel the active request' : activeSession?.platform === 'api' ? 'Send the user-provided request and persist its IR' : 'Select an API session first'}
          className="button-execute bg-cyan-600 hover:bg-cyan-500 disabled:opacity-50"
        >
          {isSending ? <X className="w-3.5 h-3.5" /> : <Send className="w-3.5 h-3.5" />}
          {isSending ? 'Cancel request' : 'Send request'}
        </button>
        <button
          type="button"
          onClick={() => void handleRequest(false)}
          disabled={isSending || isSaving || activeSession?.platform !== 'api'}
          title={activeSession?.platform === 'api' ? 'Save the request and assertions without sending' : 'Select an API session first'}
          className="button-muted disabled:opacity-50"
        >
          {isSaving ? 'Saving…' : 'Save request'}
        </button>
      </div>

      <div className="api-builder-content flex-1 flex min-h-0">
        <div className="api-config flex-1 flex flex-col border-r border-slate-800 min-w-0">
          <div className="flex flex-wrap items-center gap-1 bg-slate-900/80 border-b border-slate-800 p-2" role="tablist" aria-label="API request editor sections">
            {tabs.map((tab) => (
              <button key={tab} type="button" onClick={() => setActiveTab(tab)} role="tab" aria-selected={activeTab === tab} aria-controls={`api-builder-panel-${tab}`} id={`api-builder-tab-${tab}`} className={`min-h-12 px-3 py-1.5 text-xs font-medium rounded ${activeTab === tab ? 'bg-slate-800 text-white' : 'text-slate-400 hover:text-slate-200'}`}>
                {tab === 'headers' ? `Headers (${headers.length})` : tab === 'assertions' ? `Assertions (${assertions.length})` : tab === 'extract' ? `Extract (${extractions.length})` : 'Body'}
              </button>
            ))}
          </div>

          <div id={tabPanelId} role="tabpanel" aria-labelledby={`api-builder-tab-${activeTab}`} className="flex-1 p-3 overflow-auto bg-slate-950">
            {activeTab === 'body' && (
              <label className="block h-full text-slate-400">JSON body
                <textarea id="api-json-body" name="body" value={bodyContent} onChange={(event) => { setBodyEdited(true); setBodyContent(event.target.value); }} className="field mt-1 w-full h-[calc(100%-1.5rem)] min-h-36 font-mono resize-none" />
              </label>
            )}

            {activeTab === 'headers' && (
              <div className="space-y-2">
                {headers.map((header, index) => (
                  <div key={index} className="grid grid-cols-[1fr_1fr_auto] gap-2">
                    <label><span className="sr-only">Header name</span><input value={header.key} onChange={(event) => updateHeader(index, 'key', event.target.value)} className="field w-full font-mono" /></label>
                    <label>
                      <span className="sr-only">Header value</span>
                      <input value={header.value} aria-describedby={header.secret ? `header-secret-${index}` : undefined} onChange={(event) => updateHeader(index, 'value', event.target.value)} className="field w-full font-mono" />
                      {header.secret ? <span id={`header-secret-${index}`}>Saved secret reference</span> : null}
                    </label>
                    <button type="button" onClick={() => setHeaders((items) => items.filter((_, itemIndex) => itemIndex !== index))} className="button-small bg-slate-800 hover:bg-rose-950 text-slate-400" aria-label={`Remove header ${index + 1}`}><Trash2 className="w-3.5 h-3.5" /></button>
                  </div>
                ))}
                <button type="button" onClick={() => setHeaders((items) => [...items, { key: '', value: '' }])} className="button-small bg-slate-800 hover:bg-slate-700"><Plus className="w-3.5 h-3.5" />Add header</button>
              </div>
            )}

            {activeTab === 'assertions' && (
              <div className="space-y-2">
                <p className="text-slate-400">Save these assertions with the request, then use Run session to evaluate them.</p>
                {assertions.map((assertion, index) => (
                  <div key={index} className="grid grid-cols-[auto_1fr_1fr_auto] gap-2 items-center">
                    <select aria-label={`Assertion type ${index + 1}`} value={assertion.action} onChange={(event) => setAssertions((items) => items.map((item, itemIndex) => itemIndex === index ? { ...item, action: event.target.value as ApiAssertionDraft['action'] } : item))} className="field">
                      <option value="assertStatusCode">status</option><option value="assertJsonPath">JSONPath</option><option value="assertHeader">header</option><option value="assertResponseTime">duration</option>
                    </select>
                    {(assertion.action === 'assertJsonPath' || assertion.action === 'assertHeader') && <input value={assertion.attributeName ?? ''} onChange={(event) => setAssertions((items) => items.map((item, itemIndex) => itemIndex === index ? { ...item, attributeName: event.target.value } : item))} className="field font-mono" aria-label={`Assertion path or header ${index + 1}`} />}
                    <input value={assertion.expectedValue} onChange={(event) => setAssertions((items) => items.map((item, itemIndex) => itemIndex === index ? { ...item, expectedValue: event.target.value } : item))} className="field font-mono" aria-label={`Assertion expected value ${index + 1}`} />
                    <button type="button" onClick={() => setAssertions((items) => items.filter((_, itemIndex) => itemIndex !== index))} className="button-small bg-slate-800" aria-label={`Remove assertion ${index + 1}`}><Trash2 className="w-3.5 h-3.5" /></button>
                  </div>
                ))}
                <div className="flex flex-wrap gap-2">
                  <button type="button" onClick={() => addAssertion('assertStatusCode')} className="button-small bg-slate-800"><Plus className="w-3.5 h-3.5" />Status</button>
                  <button type="button" onClick={() => addAssertion('assertJsonPath')} className="button-small bg-slate-800"><Plus className="w-3.5 h-3.5" />JSONPath</button>
                  <button type="button" onClick={() => addAssertion('assertHeader')} className="button-small bg-slate-800"><Plus className="w-3.5 h-3.5" />Header</button>
                  <button type="button" onClick={() => addAssertion('assertResponseTime')} className="button-small bg-slate-800"><Plus className="w-3.5 h-3.5" />Duration</button>
                </div>
              </div>
            )}

            {activeTab === 'extract' && (
              <div className="space-y-2">
                <p className="text-slate-400">Extraction variables are stored in the request ActionIR and used by later steps.</p>
                {extractions.map((item, index) => (
                  <div key={index} className="grid grid-cols-[1fr_1fr_auto] gap-2">
                    <input value={item.variableName} onChange={(event) => setExtractions((items) => items.map((entry, entryIndex) => entryIndex === index ? { ...entry, variableName: event.target.value } : entry))} className="field font-mono" aria-label={`Extraction variable name ${index + 1}`} />
                    <input value={item.jsonPath} onChange={(event) => setExtractions((items) => items.map((entry, entryIndex) => entryIndex === index ? { ...entry, jsonPath: event.target.value } : entry))} className="field font-mono" aria-label={`Extraction JSONPath ${index + 1}`} />
                    <button type="button" onClick={() => setExtractions((items) => items.filter((_, itemIndex) => itemIndex !== index))} className="button-small bg-slate-800" aria-label={`Remove extraction ${index + 1}`}><Trash2 className="w-3.5 h-3.5" /></button>
                  </div>
                ))}
                <button type="button" onClick={addExtraction} className="button-small bg-slate-800"><Plus className="w-3.5 h-3.5" />Add extraction</button>
              </div>
            )}
          </div>
        </div>

        <section className="api-response flex-1 min-w-0 flex flex-col bg-slate-950" aria-labelledby="api-response-title">
          <div className="h-10 bg-slate-900/80 border-b border-slate-800 px-4 flex items-center justify-between gap-2">
            <h2 id="api-response-title" className="font-semibold text-slate-300">Live response</h2>
            {lastResponse && <div className={`flex items-center gap-2 font-mono text-[11px] ${responseIsError ? 'text-rose-300' : 'text-emerald-300'}`} role="status" aria-live="polite">
              {responseIsError ? <AlertCircle className="w-3.5 h-3.5" /> : <CheckCircle2 className="w-3.5 h-3.5" />}
              {lastResponse.status} {lastResponse.statusText}<span className="text-slate-400">{lastResponse.durationMs}ms</span>
              {lastResponse.bodyTruncated && <span className="text-amber-300">preview limited</span>}
            </div>}
          </div>
          {requestError && <div className="border-b border-rose-900/60 bg-rose-950/40 px-4 py-2 text-rose-300" role="alert">{requestError}</div>}
          <div className="flex-1 p-3 overflow-auto font-mono text-[11px] text-slate-200">
            {lastResponse ? <pre className={`m-0 p-3 rounded border overflow-auto ${responseIsError ? 'bg-rose-950/30 border-rose-900 text-rose-200' : 'bg-slate-900 border-slate-800'}`}><code>{JSON.stringify(lastResponse.data, null, 2)}</code></pre> : <div className="h-full flex flex-col items-center justify-center text-slate-600 space-y-1"><Server className="w-6 h-6 text-slate-700" /><p>No response has been requested.</p></div>}
          </div>
        </section>
      </div>
    </section>
  );
};
