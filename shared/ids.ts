import { z } from "zod";

export const HostIdSchema = z.string().min(1).brand<"HostId">();
export type HostId = z.infer<typeof HostIdSchema>;

export const AgentIdSchema = z.string().min(1).brand<"AgentId">();
export type AgentId = z.infer<typeof AgentIdSchema>;

export const WorkspaceIdSchema = z.string().min(1).brand<"WorkspaceId">();
export type WorkspaceId = z.infer<typeof WorkspaceIdSchema>;

export const ProjectIdSchema = z.string().min(1).brand<"ProjectId">();
export type ProjectId = z.infer<typeof ProjectIdSchema>;

export const ClientIdSchema = z.string().min(1).brand<"ClientId">();
export type ClientId = z.infer<typeof ClientIdSchema>;

export const WindowHandleSchema = z.string().min(1).brand<"WindowHandle">();
export type WindowHandle = z.infer<typeof WindowHandleSchema>;

export const CaptureTokenSchema = z.string().min(8).brand<"CaptureToken">();
export type CaptureToken = z.infer<typeof CaptureTokenSchema>;

export const DaemonServerIdSchema = z.string().min(1).brand<"DaemonServerId">();
export type DaemonServerId = z.infer<typeof DaemonServerIdSchema>;
