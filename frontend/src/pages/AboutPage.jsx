import { ArrowRight, Sparkles } from 'lucide-react';
import { Link } from 'react-router-dom';
import { usePublishedContent } from '../lib/useCms';
import { ConceptCTA, ConceptFooter, ConceptHeading } from '../concept/InnerCommon';

export default function AboutPage() {
  const { items } = usePublishedContent({ page:'about' });
  const facultyItems = items.filter(item => item.type === 'page-section' && item.payload.group === 'faculty');
  const teamItems = items.filter(item => item.type === 'page-section' && item.payload.group === 'students');
  const projectItems = items.filter(item => item.type === 'project');
  const faculty = facultyItems.map(item=>({
    mark:item.payload.mark || 'FC',role:item.title,text:item.body,
  }));
  const teams = teamItems.map(item=>({
    mark:item.payload.mark || 'AI',role:item.title,text:item.body,
  }));
  const projects = projectItems.map(item=>({
    id:item.id,cat:item.excerpt,title:item.title,description:item.body,tags:item.payload.tags||[],
  }));
  const intro=items.find(item=>['intro','about','hero'].includes(item.section_key));
  const mission=items.find(item=>item.section_key==='mission');
  const vision=items.find(item=>item.section_key==='vision');

  return <main className="concept-page concept-about">
    <section className="concept-about-hero">
      <div className="concept-wrap concept-about-hero__grid">
        <div className="concept-about-hero__copy">
          <span className="concept-kicker">WHO WE ARE</span>
          <h1>{intro?.title || <>About <em>AI Club.</em></>}</h1>
          {intro?.excerpt&&<p className="concept-about-hero__lead">{intro.excerpt}</p>}
          {intro?.body&&<p>{intro.body}</p>}
          <Link className="concept-button concept-button--solid" to="/login">Join our community <ArrowRight size={16}/></Link>
        </div>
      </div>
    </section>

    {(mission||vision)&&<section className="concept-wrap concept-mission" aria-labelledby="concept-mission-heading">
      <div className="concept-mission__intro"><span className="concept-kicker">ABOUT AI CLUB</span><h2 id="concept-mission-heading">{mission?.title||'Our mission'}</h2>{mission?.body&&<p>{mission.body}</p>}</div>
      {vision&&<div className="concept-mission__vision"><span className="concept-kicker">OUR VISION</span><h3>{vision.title}</h3><p>{vision.body}</p></div>}
    </section>}

    <section className="concept-wrap concept-people">
      <ConceptHeading kicker="OUR PEOPLE" description="The community grows through the people who guide it and the students who make it their own.">
        Guided by mentors.<br/><em>Driven by students.</em>
      </ConceptHeading>
      <div className="concept-people__groups">
        <div>
          <div className="concept-people__subhead"><h3>Faculty & mentors</h3><span>Guidance</span></div>
          <div className="concept-mentor-list">
            {faculty.map(item=><article className="concept-mentor" key={item.role}>
              <div className="concept-avatar concept-avatar--faculty" aria-hidden="true">{item.mark}</div>
              <div><span>FACULTY</span><h4>{item.role}</h4><p>{item.text}</p></div>
            </article>)}
            {!faculty.length&&<p className="concept-empty">Verified faculty and mentor information has not been published yet.</p>}
          </div>
        </div>
        <div>
          <div className="concept-people__subhead"><h3>Student teams</h3><span>Collaboration</span></div>
          <div className="concept-team-grid">
            {teams.map((team,index)=><article className="concept-team" key={team.role}>
              <div className={'concept-avatar concept-avatar--'+index%4} aria-hidden="true">{team.mark}</div>
              <h4>{team.role}</h4><p>{team.text}</p>
            </article>)}
            {!teams.length&&<p className="concept-empty">Verified team information has not been published yet.</p>}
          </div>
        </div>
      </div>
    </section>

    <section className="concept-wrap concept-projects-preview" id="projects">
      <div className="concept-projects-preview__heading"><span className="concept-kicker">WHAT WE BUILD</span><h2>Projects in progress.</h2></div>
      <div className="concept-projects-preview__grid">
        {projects.slice(0,3).map((project,index)=><article key={project.id}>
          <div className="concept-projects-preview__icon"><Sparkles size={23}/><span>{String(index+1).padStart(2,'0')}</span></div>
          <small>{project.cat}</small><h3>{project.title}</h3><p>{project.description}</p>
        </article>)}
      </div>
      {!projects.length&&<div className="concept-empty">No verified projects have been published yet.</div>}
    </section>
    <ConceptCTA title="Let's build a brighter tomorrow." subtitle="Wherever you are on your AI journey, there's a place to begin."/>
    <ConceptFooter/>
  </main>;
}
