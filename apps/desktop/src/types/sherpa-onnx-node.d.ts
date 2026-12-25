declare module 'sherpa-onnx-node' {
  export interface OnlineStream {
    acceptWaveform(input: { sampleRate: number; samples: Float32Array }): void;
    inputFinished(): void;
  }

  export interface OnlineRecognizer {
    createStream(): OnlineStream;
    isReady(stream: OnlineStream): boolean;
    decode(stream: OnlineStream): void;
    getResult(stream: OnlineStream): { text: string };
  }

  export const OnlineRecognizer: {
    new (config: unknown): OnlineRecognizer;
  };

  export const LinearResampler: {
    new (sourceSampleRate: number, targetSampleRate: number): {
      resample(samples: Float32Array): Float32Array;
    };
  };
}
