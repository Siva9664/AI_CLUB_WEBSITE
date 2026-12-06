import { useEffect,useState } from 'react';
import { Link,useNavigate,useParams,useSearchParams } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import PortalShell from '../portal/PortalShell';
import { PostCard,PostEditor } from '../components/CommunityComponents';
import { communityApi,communityPath } from '../lib/community';
import { CommentComposer,CommentThread } from '../components/CommunityComments';
import { useAuth } from '../context/useAuth';
import { hasPermission, P } from '../lib/permissions';

export default function CommunityPostPage(){
 const {postId}=useParams(),[params]=useSearchParams(),{session}=useAuth(),navigate=useNavigate();
 const [post,setPost]=useState(null),[error,setError]=useState(''),[version,setVersion]=useState(0),[editor,setEditor]=useState(null);
 const canModerate=hasPermission(session,P.MODERATE),review=canModerate&&params.get('review')==='1';
 useEffect(()=>{
  const controller=new AbortController();
  communityApi((review?'/admin/community':'/community')+'/posts/'+postId,{signal:controller.signal}).then(data=>{setPost(data.post);setError('');}).catch(cause=>{if(!controller.signal.aborted){setError(cause.message);setPost(null);}});
  return()=>controller.abort();
 },[postId,review,version]);
 function refresh(values){if(values)setPost(previous=>({...previous,...values}));else setVersion(previous=>previous+1);}
 return <PortalShell section="Community"><div className="community-detail"><Link className="community-back" to={communityPath(session)}><ArrowLeft size={16}/>All conversations</Link>
  {error&&<div role="alert" className="ui-card community-state"><h1>Conversation unavailable</h1><p>{error}</p><button className="ui-btn" onClick={()=>refresh()}>Try again</button></div>}
  {!post&&!error&&<div className="ui-card community-state" role="status">Loading conversation…</div>}
  {post&&<><PostCard detail post={post} canModerate={canModerate} review={review} onChange={refresh} onDelete={()=>navigate(communityPath(session))} onEdit={setEditor}/>
   {post.status==='visible'&&<section className="ui-card community-discussion"><header><span className="eyebrow">ADD YOUR PERSPECTIVE</span><h2>Discussion <span>{post.commentCount}</span></h2></header>
    {!post.isLocked&&<CommentComposer postId={post.id} onSaved={()=>refresh()}/>}
    <CommentThread key={post.id} postId={post.id} version={version} locked={post.isLocked} canModerate={canModerate} onChange={()=>refresh()}/>
   </section>}
  </>}
  {editor&&<PostEditor post={editor} onClose={()=>setEditor(null)} onSaved={()=>refresh()}/>}
 </div></PortalShell>;
}
