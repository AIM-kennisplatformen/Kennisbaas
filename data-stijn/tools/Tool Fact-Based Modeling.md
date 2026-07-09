# Tool: Fact-Based Modeling

**Thematic Group:** Data semantics

**Context**

Fact-Based Modeling (FBM), also known as fact-oriented modeling, is a conceptual modeling approach that represents information as elementary facts and the roles that objects play in those facts. Instead of describing a domain in terms of entities with attributes, FBM models the relationships between objects using natural-language fact statements. This makes models easier for domain experts to understand and validate while remaining precise enough for system and database design.1

Fact-Based Modeling is not a single methodology but a family of modeling techniques, including Object-Role Modeling (ORM), Natural Language Information Analysis Method (NIAM), and Fully Communication Oriented Information Modeling (FCO-IM).1,2

**Description of the added value/functionality/problem solving**

Traditional conceptual data modeling approaches, such as Entity-Relationship (ER) modeling and UML class diagrams, often require early design decisions about entities and attributes. Fact-Based Modeling postpones these implementation decisions by focusing solely on the facts that describe the business domain.1

This approach provides several benefits:

- Captures     business knowledge in the form of elementary facts that are easily     expressed in natural language.1 
- Enables     domain experts to validate models without requiring technical knowledge of     databases or software engineering.1 
- Reduces     ambiguity by representing business rules explicitly as constraints on     facts.1 
- Produces     technology-independent conceptual models that can later be transformed     into relational databases, UML class models, XML schemas, graph databases,     or other implementation models.1,3 
- Improves     communication between business stakeholders and software developers by     maintaining a shared business vocabulary throughout the development     process.3 

Because of its emphasis on semantics rather than implementation, Fact-Based Modeling is widely used in conceptual data modeling, enterprise information management, business rule specification, and requirements engineering.1,2

**Description**

Fact-Based Modeling represents a domain as a collection of elementary fact types, where each fact describes a relationship between one or more objects. For example, instead of defining a *Person* entity with a *BirthDate* attribute, FBM expresses the information as the fact "Person was born on Date."1

Fact-Based Modeling is attribute-free, meaning that all elementary facts are modeled uniformly as relationships. This separation between conceptual semantics and physical implementation improves model stability and facilitates automatic transformation into implementation-specific models such as relational schemas or UML class diagrams.1

Today, Fact-Based Modeling is applied in enterprise architecture, information modeling, business analysis, data governance, knowledge representation, and software engineering projects where maintaining a precise and shared understanding of business concepts is essential.1,2



**References**

1. Wikipedia     contributors. *Object–Role Modeling*. Wikipedia. [https://en.wikipedia.org/wiki/Object%E2%80%93role_modeling](https://en.wikipedia.org/wiki/Object–role_modeling?utm_source=chatgpt.com)     ↩1     ↩2     ↩3     ↩4     ↩5     ↩6     ↩7     ↩8     ↩9     ↩10     ↩11     ↩12     
2. Wikipedia     contributors. *FCO-IM*. Wikipedia. [https://en.wikipedia.org/wiki/FCO-IM](https://en.wikipedia.org/wiki/FCO-IM?utm_source=chatgpt.com) ↩1      ↩2 ↩3     
3. ORM     Foundation. *ORM in Detail*. [https://www.orm.net/overview](https://www.orm.net/overview?utm_source=chatgpt.com)     ↩1      ↩2 

# Tool: NL-SBB (Nederlandse Standaard voor het Beschrijven van Begrippen)

**Thematic Group:** Data Semantics

**Context**

NL-SBB (Nederlandse Standaard voor het Beschrijven van Begrippen) is the Dutch standard for describing concepts in glossaries, taxonomies, and thesauri. It provides a uniform framework for documenting the meaning of concepts, their definitions, preferred and alternative terms, relationships, and references to authoritative sources such as legislation. The standard aims to improve semantic interoperability by enabling organizations to describe and exchange concepts consistently, regardless of the technologies they use.1,2

NL-SBB is based on Semantic Web principles and can be published as Linked Data using standards such as SKOS, while remaining applicable in environments that do not use Linked Data technologies.1

**Description of the added value/functionality/problem solving**

Organizations frequently encounter inconsistencies in terminology, making it difficult to exchange information, integrate systems, and interpret data consistently. Different departments or organizations may use different definitions for the same concept or use the same term with different meanings.

NL-SBB addresses these challenges by providing a standardized way to document and manage concepts. The standard helps organizations to:

- Describe     concepts consistently in glossaries, taxonomies, and thesauri.1     
- Explain     concepts in clear, understandable language (B1 level), making them     accessible to both specialists and non-specialists.1 
- Link     concepts to their legal or authoritative sources, increasing transparency     and supporting regulatory compliance.1,3 
- Create     interoperable concept catalogues that can reference or reuse concepts from     other organizations.3 
- Publish     concept definitions as Linked Data, enabling semantic interoperability     across organizations and information systems.1 

By establishing a common semantic foundation, NL-SBB improves communication, information quality, data reuse, and collaboration between organizations. Within the Dutch public sector, it serves as an important building block for the Dutch Federated Data Infrastructure (NDS) and the broader movement toward semantic interoperability.2,3

**Description**

NL-SBB defines a standardized set of characteristics for describing concepts. A concept description typically includes:

- a     preferred term; 
- alternative     terms or synonyms; 
- a     clear natural-language definition; 
- explanatory     notes; 
- relationships     to broader, narrower, or related concepts; 
- references     to legislation or other authoritative sources; 
- examples     illustrating the meaning of the concept.1 

The standard provides a conceptual model that can be implemented in knowledge management tools, glossary management systems, concept repositories, and enterprise information management platforms. Because NL-SBB aligns with SKOS and Linked Data principles, concept catalogues can be published in a machine-readable and interoperable way while remaining understandable to human users.1

NL-SBB is particularly valuable for government agencies, public organizations, data stewards, enterprise architects, information architects, and knowledge managers who need to develop and maintain shared vocabularies across organizational boundaries. It complements information modeling standards such as MIM (Metamodel Informatie Modellering) by focusing specifically on the semantic description and governance of concepts.2,3



**References**

1. Geonovum.     *NL-SBB – Standaard voor het beschrijven van begrippen*. [https://docs.geostandaarden.nl/nl-sbb/nl-sbb/](https://docs.geostandaarden.nl/nl-sbb/nl-sbb/?utm_source=chatgpt.com) ↩1↩2     ↩3     ↩4     ↩5     ↩6     ↩7     ↩8     
2. Forum     Standaardisatie. *NL-SBB*. [https://www.forumstandaardisatie.nl/open-standaarden/nl-sbb](https://www.forumstandaardisatie.nl/open-standaarden/nl-sbb?utm_source=chatgpt.com)     ↩1     ↩2     ↩3     
3. Geonovum.     *Standaard voor beschrijven van begrippen (NL-SBB)*. [https://www.geonovum.nl/geo-standaarden/standaard-voor-beschrijven-van-begrippen-nl-sbb](https://www.geonovum.nl/geo-standaarden/standaard-voor-beschrijven-van-begrippen-nl-sbb?utm_source=chatgpt.com)     ↩1↩2     ↩3     ↩4

# Tool: CaseTalk

**Thematic Group:** Data semantics

**Context**

CaseTalk is an enterprise information modeling platform that enables organizations to capture, structure, and manage business knowledge using fact-oriented modeling. The platform helps create a shared understanding of business concepts, rules, processes, and information across business and IT stakeholders. By establishing a common business vocabulary and information model, CaseTalk reduces ambiguity in requirements and supports consistent communication throughout the software and data lifecycle.1,2

**Description of the added value/functionality/problem solving**

Organizations often struggle with inconsistent terminology, fragmented business knowledge, and misunderstandings between business experts and technical teams. CaseTalk addresses these challenges by providing a collaborative environment for developing business glossaries and conceptual information models before implementation.1

The platform enables organizations to:

- Establish     a common business language shared by all stakeholders.1 
- Create     and maintain formal business glossaries and information models.2     
- Improve     the quality and consistency of business requirements and data definitions.2     
- Support     enterprise information governance through centralized repositories,     version management, and collaboration.3 
- Generate     technical artefacts that facilitate implementation and integration with     software systems.3,4 

As a result, CaseTalk helps reduce communication errors, improve data quality, and provide a solid foundation for enterprise architecture, data management, software development, and digital transformation initiatives.1,3

**Description**

CaseTalk consists of several integrated components for enterprise information management:

- **CaseTalk     Modeler** provides functionality for creating fact-oriented information     models, business glossaries, taxonomies, ontologies, and business rules     using natural language representations.2 
- **CaseTalk     Manager** offers centralized repository management, collaborative     modeling, version control, impact analysis, and governance capabilities     for enterprise-scale information models.3 
- **CaseTalk     Portal** publishes models and business glossaries as searchable web     portals, making enterprise knowledge accessible to both business users and     technical teams. It also supports the publication of generated technical     artefacts such as XML schemas and JSON structures.4 

The platform is intended for business analysts, enterprise architects, information architects, data architects, domain experts, and software engineers who require consistent business semantics throughout the development lifecycle.1,2

![img](file:////Users/robert/Library/Group%20Containers/UBF8T346G9.Office/TemporaryItems/msohtmlclip/clip_image001.png)

**References**

1. CaseTalk.     *CaseTalk – Enterprise Information Management Platform*. https://www.casetalk.com/ ↩1 ↩2     ↩3     ↩4     ↩5     
2. CaseTalk.     *CaseTalk Modeler*. https://www.casetalk.com/products/modeler     ↩1     ↩2     ↩3     ↩4     ↩5     
3. CaseTalk.     *CaseTalk Manager*. https://www.casetalk.com/products/manager     ↩1 ↩2 ↩3     ↩4     
4. CaseTalk.     *CaseTalk Portal*. [https://www.casetalk.com/products/portal](https://www.casetalk.com/products/portal?utm_source=chatgpt.com) ↩1     ↩2

 