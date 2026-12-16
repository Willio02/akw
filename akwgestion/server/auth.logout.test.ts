import { describe, expect, it } from 'vitest';
import { appRouter } from './routers';
import { CSRF_COOKIE_NAME, SESSION_COOKIE_NAME } from './accounts';
import type { TrpcContext } from './_core/context';

describe('AKW logout',()=>{
  it('clears the secure session and CSRF cookies without accepting a platform user',async()=>{
    const cleared:{name:string;options:Record<string,unknown>}[]=[];
    const ctx:TrpcContext={user:null,account:null,csrf:'unit-only',authSession:null,req:{method:'POST',headers:{}} as TrpcContext['req'],res:{clearCookie(name:string,options:Record<string,unknown>){cleared.push({name,options});}} as TrpcContext['res']};
    expect(await appRouter.createCaller(ctx).auth.logout()).toEqual({success:true});
    expect(cleared.map(c=>c.name)).toEqual([SESSION_COOKIE_NAME,CSRF_COOKIE_NAME]);
    expect(cleared[0].options).toMatchObject({maxAge:-1,secure:true,sameSite:'none',httpOnly:true,path:'/'});
    expect(cleared[1].options).toMatchObject({maxAge:-1,secure:true,sameSite:'none',httpOnly:false,path:'/'});
  });
});
