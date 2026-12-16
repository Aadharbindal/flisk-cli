import { Command } from "commander";
import { withTrailingSlash } from "../utils/service-urls.js";
export { withTrailingSlash };
/** One warning a status check produced. `kind` tells the summaries below which check failed. */
export interface ServiceStatusWarning {
    kind: "http" | "port" | "docker";
    /** The warning text without the leading ⚠️, so it can also ride in the `--json` warnings array. */
    message: string;
}
export declare function determineDefaultDomain(dockerUp?: boolean, report?: (message: string) => void, projectRoot?: string | null, dockerSnapshot?: DockerSnapshot): string;
export declare function checkServiceStatus(serviceName: string, _port?: number, url?: string, report?: (warning: ServiceStatusWarning) => void, dockerSnapshot?: DockerSnapshot): Promise<"running" | "stopped" | "unknown">;
/** The running containers one `docker ps` listed: each name with its comma-separated labels. */
export interface DockerSnapshot {
    containers: Array<{
        name: string;
        labels: string;
    }>;
}
/**
 * Lists the running containers once per `networks` run (#871). The listing answers three questions without another
 * docker process: whether the daemon is up (null when it is not), which services have a container, and which Traefik
 * hosts are routed. When the daemon is down, every per-service Docker lookup would fail the same way, so the run skips
 * them behind a single warning.
 */
export declare function readDockerSnapshot(): Promise<DockerSnapshot | null>;
export declare const networksCommand: Command;
