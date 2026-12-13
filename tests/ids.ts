import {
  AgentIdSchema, CaptureTokenSchema, ClientIdSchema, DaemonServerIdSchema, HostIdSchema, ProjectIdSchema, WindowHandleSchema, WorkspaceIdSchema,
} from "../shared/ids";

export const hostId = (value: string) => HostIdSchema.parse(value);
export const agentId = (value: string) => AgentIdSchema.parse(value);
export const workspaceId = (value: string) => WorkspaceIdSchema.parse(value);
export const projectId = (value: string) => ProjectIdSchema.parse(value);
export const clientId = (value: string) => ClientIdSchema.parse(value);
export const windowHandle = (value: string) => WindowHandleSchema.parse(value);
export const captureToken = (value: string) => CaptureTokenSchema.parse(value);
export const daemonServerId = (value: string) => DaemonServerIdSchema.parse(value);
