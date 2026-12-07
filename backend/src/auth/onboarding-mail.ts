import { Injectable } from '@nestjs/common';

export interface OnboardingMessage {
  kind: 'INVITATION' | 'VERIFICATION';
  email: string;
  link: string;
}

@Injectable()
export class OnboardingMail {
  send(message: OnboardingMessage): Promise<void> {
    // A real transport requires separate deployment approval. Never print links.
    return Promise.reject(
      new Error(
        `Onboarding mail delivery is not configured for ${message.kind}.`,
      ),
    );
  }
}
