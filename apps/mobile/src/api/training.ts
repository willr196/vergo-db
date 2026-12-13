import apiClient from './client';
import type { TrainingAttemptResult, TrainingCertificate, TrainingCourseDetail, TrainingSummary } from '../types';

interface ApiEnvelope<T> {
  ok: boolean;
  data?: T;
  error?: string;
}

// Staff training: the same courses as the website's My training
// (apps/api src/config/training.ts). Answers are marked on the server and
// only come back after a pass.
export const trainingApi = {
  async getSummary(): Promise<TrainingSummary> {
    const response = await apiClient.get<ApiEnvelope<TrainingSummary>>('/api/v1/mobile/training');
    if (!response.data.ok || !response.data.data) throw new Error(response.data.error || 'Failed to load your training');
    return response.data.data;
  },

  async getCourse(key: string): Promise<TrainingCourseDetail> {
    const response = await apiClient.get<ApiEnvelope<TrainingCourseDetail>>(`/api/v1/mobile/training/${encodeURIComponent(key)}`);
    if (!response.data.ok || !response.data.data) throw new Error(response.data.error || 'Course not found');
    return response.data.data;
  },

  async attempt(key: string, answers: Record<string, number>): Promise<TrainingAttemptResult> {
    const response = await apiClient.post<ApiEnvelope<TrainingAttemptResult>>(`/api/v1/mobile/training/${encodeURIComponent(key)}/attempt`, { answers });
    if (!response.data.ok || !response.data.data) throw new Error(response.data.error || 'Could not send your answers');
    return response.data.data;
  },

  async getCertificate(key: string): Promise<TrainingCertificate> {
    const response = await apiClient.get<ApiEnvelope<TrainingCertificate>>(`/api/v1/mobile/training/${encodeURIComponent(key)}/certificate`);
    if (!response.data.ok || !response.data.data) throw new Error(response.data.error || 'Pass the course to get its certificate');
    return response.data.data;
  },
};

export default trainingApi;
