/**
 * The founder chat thread for one project (founder chat step 9). One thread per project, owned by the
 * project's signed-in owner; the id comes from the trusted project id, never from a request body.
 * Same shape as the onboarding thread (`onb_<project>`); privacy/delete.ts removes and exports both.
 */
export const CHAT_THREAD = (projectId: string): string => `chat_${projectId}`;
