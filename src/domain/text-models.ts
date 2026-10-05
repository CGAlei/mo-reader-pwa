export interface TextModelOption {
  id: string;
  label: string;
  inputUsdPerMillion: number;
  outputUsdPerMillion: number;
  note: string;
}

export const TEXT_MODELS: readonly TextModelOption[] = [
  {
    id: 'deepseek/deepseek-v4.1-flash',
    label: 'DeepSeek V4.1 Flash · referencia principal',
    inputUsdPerMillion: 0.13,
    outputUsdPerMillion: 0.52,
    note: 'El más fiable en las pruebas reales de Mo Reader.',
  },
  {
    id: 'tencent/hy3',
    label: 'Tencent Hy3 · candidato de prueba',
    inputUsdPerMillion: 0.0825,
    outputUsdPerMillion: 0.33,
    note: 'Modo directo sin razonamiento y soporte de JSON.',
  },
  {
    id: 'minimax/minimax-m3',
    label: 'MiniMax M3 · candidato de prueba',
    inputUsdPerMillion: 0.23,
    outputUsdPerMillion: 0.96,
    note: 'Modelo chino con contexto amplio y respuestas estructuradas.',
  },
  {
    id: 'moonshotai/kimi-k2.6',
    label: 'Kimi K2.6 · alternativa de mayor coste',
    inputUsdPerMillion: 0.58,
    outputUsdPerMillion: 3.4,
    note: 'Alternativa china para textos extensos y JSON estructurado.',
  },
  {
    id: 'xiaomi/mimo-v2.6-flash',
    label: 'MiMo 2.6 Flash · compatibilidad',
    inputUsdPerMillion: 0.11,
    outputUsdPerMillion: 0.28,
    note: 'Se conserva para comparar; seguir instrucciones requiere validación.',
  },
] as const;

export function getTextModel(id: string): TextModelOption | undefined {
  return TEXT_MODELS.find((model) => model.id === id);
}

export function formatModelPrice(model: TextModelOption): string {
  const format = (value: number) => value.toLocaleString('en-US', { maximumFractionDigits: 3 });
  return `$${format(model.inputUsdPerMillion)} entrada · $${format(model.outputUsdPerMillion)} salida por 1 M de tokens`;
}
