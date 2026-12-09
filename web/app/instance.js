export async function getInstance() {
  const operatorName = process.env.ZAPSPOT_OPERATOR_NAME?.trim() || null;
  const backend = process.env.ZAPSPOT_LOCAL_API_ORIGIN;
  if (!backend) return { operatorName };

  try {
    const response = await fetch(new URL("/api/instance", backend), {
      cache: "no-store", signal: AbortSignal.timeout(1500), redirect: "error",
    });
    if (response.ok) {
      const instance = await response.json();
      return { operatorName: typeof instance.operatorName === "string" ? instance.operatorName : operatorName };
    }
  } catch {
    // The public pages remain available if the API is starting or unreachable.
  }
  return { operatorName };
}
