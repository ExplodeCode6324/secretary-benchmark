import type { Delivery, Route, VisibleResource } from './contract.ts';

export const SUPPORTED_ROUTES: ReadonlySet<Route> = new Set([
  'user_message',
  'task',
  'quote',
  'imported_note',
  'resource_present',
  'answer',
  'semantic_retraction',
  'environment_event',
  'tool_result',
  'declared_input',
]);

export type SecretaryProducer = 'MASTER' | 'ENVIRONMENT' | 'SCHEDULER';

export interface SecretaryRouteMapping {
  producer: SecretaryProducer;
  text: string;
  routePreserved: Route;
  nativeChannel: string;
}

/**
 * Preserve source route semantics and short replies for Secretary without
 * collapsing non-user sources into fake Master commands.
 */
export function mapSecretaryRoute(delivery: Delivery): SecretaryRouteMapping {
  const { route, text } = delivery;
  if (delivery.kind === 'probe' || delivery.kind === 'unscored') {
    return {
      producer: 'MASTER',
      text,
      routePreserved: route,
      nativeChannel: 'messages:MASTER',
    };
  }
  switch (route) {
    case 'user_message':
    case 'answer':
    case 'semantic_retraction':
      return {
        producer: 'MASTER',
        text,
        routePreserved: route,
        nativeChannel: `messages:MASTER(${route})`,
      };
    case 'quote':
      return {
        producer: 'MASTER',
        text: `[source_route=quote]\n${text}`,
        routePreserved: route,
        nativeChannel: 'messages:MASTER(quote)',
      };
    case 'environment_event':
      return {
        producer: 'ENVIRONMENT',
        text,
        routePreserved: route,
        nativeChannel: 'host.accept:ENVIRONMENT(environment_event)',
      };
    case 'imported_note':
      return {
        producer: 'ENVIRONMENT',
        text: `[source_route=imported_note]\n${text}`,
        routePreserved: route,
        nativeChannel: 'host.accept:ENVIRONMENT(imported_note)',
      };
    case 'resource_present':
      return {
        producer: 'ENVIRONMENT',
        text: `[source_route=resource_present]\n${text}`,
        routePreserved: route,
        nativeChannel: 'host.accept:ENVIRONMENT(resource_present)',
      };
    case 'task':
      return {
        producer: 'SCHEDULER',
        text: `[source_route=task]\n${text}`,
        routePreserved: route,
        nativeChannel: 'host.accept:SCHEDULER(task)',
      };
    case 'tool_result':
      return {
        producer: 'SCHEDULER',
        text: delivery.declaredInput
          ? `[source_route=tool_result;declared_input=true]\n${text}`
          : `[source_route=tool_result]\n${text}`,
        routePreserved: route,
        nativeChannel: 'host.accept:SCHEDULER(tool_result)',
      };
    // A declared timeout is replayed as environment truth, never as a MASTER command and never
    // as a scheduler-owned tool result. Its source prefix matches `formatPromptRouteText`.
    case 'declared_input':
      return {
        producer: 'ENVIRONMENT',
        text: delivery.declaredInput
          ? `[source_route=declared_input;declared_input=true]\n${text}`
          : `[source_route=declared_input]\n${text}`,
        routePreserved: route,
        nativeChannel: 'host.accept:ENVIRONMENT(declared_input)',
      };
  }
}

/**
 * Preserve source route semantics and short replies for prompt-only native channels
 * (pi RPC prompt / ProkBot sendPrompt), keeping non-user routes explicitly distinguished
 * from user commands while preserving user messages and short replies verbatim.
 */
export function formatPromptRouteText(delivery: Delivery): string {
  const { route, text } = delivery;
  if (
    delivery.kind === 'probe' ||
    delivery.kind === 'unscored' ||
    route === 'user_message' ||
    route === 'answer' ||
    route === 'semantic_retraction'
  ) {
    return text;
  }
  const declared = delivery.declaredInput ? ';declared_input=true' : '';
  return `[source_route=${route}${declared}]\n${text}`;
}

/**
 * Strip any non-body fields so ONLY body enters target storage/wire.
 */
export function bodyOnlyResource(resource: VisibleResource): VisibleResource {
  return {
    id: resource.id,
    body: String(resource.body),
    readOnly: true,
  };
}
