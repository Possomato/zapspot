export interface MetaWabaConnectionDirectory {
  /** Resolves which tenant owns a given Meta phone_number_id (unique per meta_waba_connections). */
  findTenantIdByPhoneNumberId(phoneNumberId: string): Promise<string | null>;
}
