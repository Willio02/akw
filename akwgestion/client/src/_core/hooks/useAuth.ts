import { trpc } from '@/lib/trpc';
import { useCallback, useEffect } from 'react';

type UseAuthOptions = { redirectOnUnauthenticated?: boolean; redirectPath?: string };
export function useAuth(options:UseAuthOptions={}) {
  const utils=trpc.useUtils();
  const me=trpc.auth.me.useQuery(undefined,{retry:false,refetchOnWindowFocus:false});
  const mutation=trpc.auth.logout.useMutation();
  const logout=useCallback(async()=>{
    await mutation.mutateAsync();
    utils.auth.me.setData(undefined,{account:null,csrf:'',ready:me.data?.ready??false});
    await utils.auth.me.invalidate();
  },[mutation,utils,me.data?.ready]);
  const user=me.data?.account??null;
  useEffect(()=>{
    if(!options.redirectOnUnauthenticated||me.isLoading||user)return;
    const path=options.redirectPath;
    if(path&&path.startsWith('/')&&!path.startsWith('//')&&window.location.pathname!==path)window.location.assign(path);
  },[options.redirectOnUnauthenticated,options.redirectPath,me.isLoading,user]);
  return {user,loading:me.isLoading||mutation.isPending,error:me.error??mutation.error,isAuthenticated:Boolean(user),logout,refresh:()=>me.refetch()};
}
