export async function getInstance() {
  const operatorName = process.env.ZAPSPOT_OPERATOR_NAME?.trim() || null;
  const backend = process.env.ZAPSPOT_LOCAL_API_ORIGIN;
  if (!backend) return { operatorName, webInboxEnabled: false };

  try {
    const response = await fetch(new URL("/api/instance", backend), {
      cache: "no-store", signal: AbortSignal.timeout(1500), redirect: "error",
    });
    if (response.ok) {
      const instance = await response.json();
      if (typeof instance.webInboxEnabled === "boolean") {
        return {
          operatorName: typeof instance.operatorName === "string" ? instance.operatorName : operatorName,
          webInboxEnabled: instance.webInboxEnabled,
        };
      }
    }
  } catch {
    // The public pages remain available if the API is starting or unreachable.
  }
  return { operatorName, webInboxEnabled: null };
}
