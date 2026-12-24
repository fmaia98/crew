export interface PhoneDevice {
  name: string;
  lastSeen: number;
}

export interface MobileStatus {
  configured: boolean;
  push?: boolean;
  testFlightUrl?: string | null;
  devices?: PhoneDevice[];
  live?: string[];
  origins?: string[];
}
