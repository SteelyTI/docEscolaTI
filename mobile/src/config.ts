export function conferirUrl(url: string, dev: boolean){
  if(!dev && !/^https:\/\//.test(url)){
    throw new Error('A URL da API precisa começar com https:// fora do modo de desenvolvimento. URL configurada: ' + url)
  }
  return url
}

export const URL_API = conferirUrl(process.env.EXPO_PUBLIC_API_URL || 'http://10.0.2.2:8000/api/v1', __DEV__)
export const USAR_MOCK = __DEV__ && process.env.EXPO_PUBLIC_USAR_MOCK == 'sim'
export const SUPABASE_URL = process.env.EXPO_PUBLIC_SUPABASE_URL ? conferirUrl(process.env.EXPO_PUBLIC_SUPABASE_URL, __DEV__) : ''
export const SUPABASE_ANON_KEY = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY || ''
