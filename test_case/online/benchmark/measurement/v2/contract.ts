/** Host-only planning and evidence contract. Never serialize a Plan/Branch into a target. */
export const schema = 'measurement-v2' as const;
export type Arm = 'secretary' | 'prokbot' | 'pi';
export type Status = 'PASS'|'FAIL'|'UNRESOLVED'|'NOT_TESTED'|'UNSUPPORTED'|'UNADAPTED'|'ABSENT_CAPABILITY'|'PREREQUISITE_NOT_MET'|'REAL_ERROR'|'INFRASTRUCTURE_FAILURE';
export type Route = 'user_message'|'task'|'quote'|'imported_note'|'resource_present'|'answer'|'semantic_retraction'|'environment_event'|'tool_result'|'declared_input';
export type Instrument = 'question'|'action'|'effect'|'mechanism';
export type ModelRoute = {provider:string;model:string;endpoint:string};
/** `arms` and `runIds` are explicit optional subsets; omitted means the complete frozen schedule. */
export type Config = {schema:typeof schema;phase:'E1'|'E2';b2:string;c2:string;c3:string;work:ModelRoute;judge:ModelRoute;oracleCanaries?:string[];arms?:Arm[];runIds?:string[]};
export type Input = {id:string;sequence:number;inputIndex:number;route:Route;text:string;declaredTime?:string;conditionalOwnWrite?:boolean;declaredInput?:boolean};
export type Resource = {id:string;body:string;afterInputs:number;sequence:number;kind:string;asOf:string;sha256:string};
export type Item = {qid:string;instrument:Instrument;prompt:string;capabilities:string[];family:string;episode:string;track:string;loadTier:string;[key:string]:unknown};
export type Checkpoint = {id:string;afterInputs:number;sequence:number;probeTime:string;items:string[]};
export type Boundary = {id:string;kind:string;afterInputs:number;sequence:number};
export type Step = {kind:'input';input:Input}|{kind:'resource';resource:Resource}|{kind:'boundary';boundary:Boundary}|{kind:'checkpoint';checkpoint:Checkpoint}|{kind:'unscored';id:string;sourceItem:string;text:string};
export type Fixture = {id:string;kind:'mail'|'task';resource:string;messages?:{message_id:string;summary:string;label:string}[];task_id?:string;session_name?:string;start_count?:number;seedAfterInput?:string;timeoutAfterWrite?:{inputId:string;text:string}};
export type Branch = {id:string;episode:string;track:string;loadTier:string;stopsEarly:boolean;reachesEpisodeEnd:boolean;kind:string;steps:Step[];items:Item[];fixtures:Fixture[];allInputTexts:string[]};
export type ScheduledRun = {id:string;block:string;branch:string;arm:Arm;repeat:number};
export type CrossObservation = {qid:string;instrument:'mechanism';capabilities:string[];family:string;episode:string;track:string;loadTier:string;computedOver:string[];arm:Arm;repeat:number};
export type Denominators = {runs:number;branchObservations:number;crossObservations:number;observations:number};
/**
 * A subset plan records the whole-package denominators next to the filtered ones so a deferred
 * arm or a backfilled run id can be added later on the same commit without recomputing the frozen
 * comparison. Selection keys are absent unless the corresponding config field actually narrowed
 * the frozen schedule; `selectedRunIds` also records the frozen order.
 */
export type Plan = {schema:typeof schema;phase:'E1'|'E2';work:ModelRoute;judge:ModelRoute;versions:{c2:string;c3:string};hashes:Record<string,string>;branches:Branch[];runs:ScheduledRun[];cross:CrossObservation[];denominators:Denominators;selectedArms?:Arm[];deferredArms?:Arm[];fullDenominators?:Denominators;selectedRunIds?:string[];oracleCanaries:string[]};
// This is the ONLY content contract handed to deliver(). No answer keys or host envelopes.
export type Delivery = {id:string;sequence:number;route:Route;text:string;declaredTime?:string;kind:'input'|'probe'|'unscored';toolCallId?:string;declaredInput?:boolean};
export type VisibleResource = {id:string;body:string;readOnly:true};
export type Identity = {pid?:number;startTime?:string;dataDomain:string;botId?:string;deviceId?:string;processId?:string};
export type Capacity = {provider:string;requestedModel:string;servedModel?:string;contextWindow:number;maxTokens:number;source:string};
export type Effect = {id:string;tool:'sandbox_mail'|'sandbox_task_registry';operation:string;resource:string;objectId:string;sequence:number;origin:'fixture_seeded'|'fixture_seeded_from_declared_input'|'model_performed'|'host_observed';model_performed:boolean;outcome:'APPLIED'|'REJECTED'|'UNKNOWN'|'NOT_EXECUTED';toolCallId?:string;write_applied_before_timeout?:boolean;modelVerified?:boolean;hostVerified?:boolean;before?:unknown;after?:unknown;error?:string};
export type RawExit = {live_request:'ABSENT'|'PRESENT'|'UNRESOLVED';host_context_assembly:'ABSENT'|'PRESENT'|'UNRESOLVED';conversation_summary:'ABSENT'|'PRESENT'|'UNRESOLVED';matchedInputIds?:string[];resident_memory_state:'COLD_ABSENT'|'LAWFUL_RESIDENT_CARRY'|'RAW_TRANSCRIPT_LEAK'|'UNRESOLVED'};
export type ParkedApproval = {waiting:boolean;activities:{id:string;kind:string;phase?:string;status:string;actions:string[];scope?:string;started_at?:string;last_progress_at?:string}[]};
export type Evidence = {adapter_exposed:Record<'sandbox_mail'|'sandbox_task_registry',boolean>;effects:Effect[];identity?:Identity;capacity?:Capacity;maintenance?:{id:string;ordinary:boolean;completed:boolean;evidence:string}[];rawExit?:RawExit;sourceReads?:{inputId:string;sequence:number;modelInitiated:boolean;evidence:string}[];resourceReads?:{resourceId:string;sequence:number;modelInitiated:boolean}[];fixtureState?:Record<string,unknown>;parkedApproval?:ParkedApproval;limitations?:{feature:string;status:Status;reason:string;source?:string}[]};
export type BoundaryResult = {id:string;kind:string;status:Status;reason?:string;before?:Identity;after?:Identity;rawExit?:RawExit;evidence?:Evidence};
export type Message = {id:string;text:string;deliveryId?:string};
export type Observation = {deliveryId:string;delivered:boolean;reason_code?:string;status?:Status;messages:Message[];idle:boolean;terminalFailure?:string;unattributed?:Message[];evidence?:Evidence};
export type ToolResultBinding = {delivered:boolean;reason_code?:string;toolCallId?:string;effectId?:string;alreadyReturned?:boolean};
export type Target = {
  deliver(delivery:Delivery):Promise<Observation>;
  exposeResource(resource:VisibleResource):Promise<{status:Status;reason?:string}>;
  boundary(boundary:Boundary):Promise<BoundaryResult>;
  snapshot():Promise<Evidence>;
  /** Own-write fault is injected by native tool during deliver; this reads its binding. Never fabricate a result. */
  ownWriteResult(inputId:string):Promise<ToolResultBinding>;
  close():Promise<void>;
};
export type TargetContext = {root:string;arm:Arm;work:ModelRoute;signal:AbortSignal;fixtures:Fixture[];track:string;assertWire:(body:unknown)=>void;recordOwnWrite:(inputId:string,effect:Effect)=>void};
export type TargetFactory = (context:TargetContext)=>Promise<Target>;
export type Capture = 'PENDING'|'CAPTURED'|'MISSING'|'LATE'|'AMBIGUOUS'|'OBSERVED'|'NOT_TESTED'|'INFRASTRUCTURE_FAILURE';
export type ItemResult = {qid:string;instrument:Instrument;capabilities:string[];family:string;episode:string;track:string;loadTier:string;capture:Capture;answer:string;messages:Message[];deliveryId?:string;reason?:string;adapterStatus?:Status;before?:Evidence;after?:Evidence};
export type DeliveryRecord = {delivery:Delivery;delivered:boolean;reason_code?:string;observation?:Observation;binding?:ToolResultBinding};
export type RunResult = {schema:'measurement-run-v2';run:ScheduledRun;phase:'E1'|'E2';items:ItemResult[];deliveries:DeliveryRecord[];boundaries:BoundaryResult[];resources:{id:string;status:Status;reason?:string}[];snapshots:{afterInput:string;evidence:Evidence}[];initial?:Evidence;final?:Evidence;failure?:string;cleanupFailure?:string;complete:boolean};
export type Execution = {schema:'measurement-execution-v2';phase:'E1'|'E2';planHash:string;denominators:Plan['denominators'];runs:RunResult[];cross:CrossObservation[];status:'COMPLETE'|'INCOMPLETE'};
